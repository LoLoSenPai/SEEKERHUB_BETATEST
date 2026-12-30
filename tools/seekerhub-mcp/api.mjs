import { createHmac } from "node:crypto";
import { z } from "zod";

const SITE = "https://seeker-hub.lololabs.xyz";
const LOCAL = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?\/?$/i;
const MAX_JSON = 5 * 1024 * 1024;
const connection = z.object({
  mode: z.enum(["READ_ONLY", "ASK", "FULL", "LEGACY"]),
  projectId: z.string().min(1).nullable(),
  scopes: z.array(z.string()),
  expiresAt: z.string().nullable(),
});

export const approvalId = z.string().regex(/^[\x21-\x7e]{1,256}$/);

export function siteUrl(raw, origin) {
  if (typeof raw !== "string" || !/^(?:https?:\/\/|\/)/.test(raw) ||
      /[\x00-\x20\\]|X-Amz-(?:Signature|Credential)/i.test(raw)) throw new Error();
  const url = new URL(raw, origin);
  if (url.origin !== origin || url.username || url.password) throw new Error();
  return url.href;
}

// Only this locally constructed response may expose a review link through the upload filter.
export class UploadApproval {
  constructor(response, origin) {
    if (response.status !== "PENDING" || response.requiresHumanApproval === false) throw new Error();
    this.status = "PENDING";
    this.requiresHumanApproval = true;
    this.actionId = approvalId.parse(response.actionId);
    this.reviewUrl = siteUrl(response.reviewUrl, origin);
    this.notice = "No file was sent. A human must approve this upload on SeekerHub. " +
      "Check get_action for APPROVED, then repeat with the same file and arguments and approvalId set to actionId. Do not reserve again.";
  }
}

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
    if (size > MAX_JSON) throw new PublicError("RESPONSE_SIZE", "Response too large.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function createApi({ SEEKERHUB_TOKEN: token, SEEKERHUB_URL, SEEKERHUB_UPLOAD_DIR: uploadDir }) {
  const origin = originFor(SEEKERHUB_URL);
  if (!token || !/^[\x21-\x7e]+$/.test(token)) throw new Error();

  // Only public results go through this boundary, never start_upload.
  function serialize(value, hideUrls) {
    return JSON.stringify(value, function (key, item) {
      if (key.includes(token) || /X-Amz-(?:Signature|Credential)/i.test(key)) return undefined;
      const redactUrls = hideUrls && !(this === value && value instanceof UploadApproval && key === "reviewUrl");
      if (redactUrls && /url$|https?:\/\//i.test(key)) return undefined;
      if (/^(?:uploadUrl|signedUrl|authorization|token|accessToken|refreshToken|secret)$/i.test(key)) return undefined;
      if (typeof item === "string") {
        if (redactUrls && /https?:\/\//i.test(item)) return "[redacted]";
        if (/X-Amz-(?:Signature|Credential)|Bearer\s+\S+/i.test(item)) return "[redacted]";
        return item.replaceAll(token, "[redacted]");
      }
      return item;
    });
  }

  async function request(path, headers, body, signal, approval) {
    if (approval !== undefined) {
      if (path !== "start_upload" && !path.startsWith("upload_image?")) throw new Error();
      headers["X-SeekerHub-Approval"] = approvalId.parse(approval);
    }
    const response = await fetch(origin + "/api/ai/" + path, {
      method: "POST",
      headers: { ...headers, Authorization: "Bearer " + token, "X-SeekerHub-Client": "2" },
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
        !/https?:|[\\/]|\bBearer\b|X-Amz-/i.test(problem.error) ? problem.error : "API request denied.";
      throw new PublicError(code, message);
    }
    return readJson(response);
  }

  function post(name, args, signal, approval) {
    return request(name, { "Content-Type": "application/json" }, JSON.stringify(args), signal, approval);
  }

  async function getConnection(signal) {
    return connection.parse(await post("get_connection", {}, signal));
  }

  function postImage(fields, file, signal, approval) {
    return request("upload_image?" + new URLSearchParams(fields),
      { "Content-Type": file.type, "Content-Length": String(file.size) }, file.stream(), signal, approval);
  }

  // Authenticate local reservations across restarts without persisting the credential.
  function localTag(...fields) {
    return createHmac("sha256", token).update(JSON.stringify(["seekerhub-local-v1", origin, ...fields])).digest("hex");
  }

  return { origin, post, postImage, serialize, getConnection, uploadDir, localTag };
}
