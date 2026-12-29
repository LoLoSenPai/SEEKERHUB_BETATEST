const SITE = "https://seeker-hub.lololabs.xyz";
const LOCAL = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?\/?$/i;
const MAX_JSON = 5 * 1024 * 1024;

export class PublicError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function originFor(value = SITE) {
  if (value === SITE || value === SITE + "/") return SITE;
  if (!LOCAL.test(value)) throw new Error();
  return new URL(value).origin;
}

async function readJson(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_JSON) throw new PublicError("RESPONSE_SIZE", "Réponse trop volumineuse.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function createApi({ SEEKERHUB_TOKEN: token, SEEKERHUB_URL }) {
  const origin = originFor(SEEKERHUB_URL);
  if (!token || !/^[\x21-\x7e]+$/.test(token)) throw new Error();

  // Only public results go through this boundary, never start_upload.
  function serialize(value, hideUrls) {
    return JSON.stringify(value, (key, item) => {
      if (key.includes(token) || /X-Amz-(?:Signature|Credential)/i.test(key)) return undefined;
      if (hideUrls && /url$|https?:\/\//i.test(key)) return undefined;
      if (/^(?:uploadUrl|signedUrl|authorization|token|accessToken|refreshToken|secret)$/i.test(key)) return undefined;
      if (typeof item === "string") {
        if (hideUrls && /https?:\/\//i.test(item)) return "[masqué]";
        if (/X-Amz-(?:Signature|Credential)|Bearer\s+\S+/i.test(item)) return "[masqué]";
        return item.replaceAll(token, "[masqué]");
      }
      return item;
    });
  }

  async function request(path, headers, body, signal) {
    const response = await fetch(origin + "/api/ai/" + path, {
      method: "POST",
      headers: { ...headers, Authorization: "Bearer " + token },
      body,
      duplex: "half",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(path === "finalize_upload" ? 300_000 : 60_000)]),
    });
    if (!response.ok) {
      const problem = await readJson(response).catch(() => null);
      const code = typeof problem?.code === "string" && /^[\w.-]{1,80}$/.test(problem.code)
        ? problem.code : "HTTP_" + response.status;
      const message = typeof problem?.error === "string" && problem.error.length <= 500 &&
        !/https?:|[\\/]|\bBearer\b|X-Amz-/i.test(problem.error) ? problem.error : "Appel API refusé.";
      throw new PublicError(code, message);
    }
    return readJson(response);
  }

  function post(name, args, signal) {
    return request(name, { "Content-Type": "application/json" }, JSON.stringify(args), signal);
  }

  function postImage(fields, file, signal) {
    return request("upload_image?" + new URLSearchParams(fields),
      { "Content-Type": file.type, "Content-Length": String(file.size) }, file.stream(), signal);
  }

  return { origin, post, postImage, serialize };
}
