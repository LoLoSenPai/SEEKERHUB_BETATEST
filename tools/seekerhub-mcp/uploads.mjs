import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";
import { originFor, PublicError } from "./api.mjs";
import { imageType, MAX_IMAGE } from "./images.mjs";

const APK = "application/vnd.android.package-archive";
const MAX_APK = 5 * 1024 ** 3;
const types = new Map([
  [".apk", APK], [".png", "image/png"], [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"], [".webp", "image/webp"],
]);
const sensitive = /(?:^|[_. -])(?:env|secrets?|credentials?|tokens?|passwords?|id_rsa|keystore|jks|pem|key|p12|pfx|wallet|seed|private[-_ ]?key)(?:$|[_. -])/i;
const device = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

async function resolveFile(root, relative) {
  const parts = relative.split(/[\\/]/);
  if (parts.some(p => !p || p.startsWith(".") || /[:\x00-\x1f]|[. ]$/.test(p) ||
      sensitive.test(p) || device.test(p))) throw new Error();

  let file = root;
  for (const part of parts) {
    file = path.join(file, part);
    if ((await lstat(file)).isSymbolicLink()) throw new Error();
  }
  const actual = await realpath(file);
  const local = path.relative(root, actual);
  if (!local || local === ".." || local.startsWith(".." + path.sep) || path.isAbsolute(local)) throw new Error();
  return actual;
}

async function inspectFile(dir, relative, apk) {
  const root = await realpath(dir);
  const file = await resolveFile(root, relative);
  const type = types.get(path.extname(file).toLowerCase());
  if (!type || (type === APK) !== apk) throw new Error();
  const before = await lstat(file, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n) throw new Error();

  // Validate and stream the same descriptor, even if the filename is replaced.
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = await handle.stat({ bigint: true });
    const size = Number(stat.size);
    if (!stat.isFile() || before.dev !== stat.dev || before.ino !== stat.ino || stat.nlink !== 1n ||
        !size || size > (apk ? MAX_APK : MAX_IMAGE) || await resolveFile(root, relative) !== file) throw new Error();
    const header = Buffer.alloc(12);
    await handle.read(header, 0, header.length, 0);
    if (apk ? header.readUInt32BE() !== 0x504b0304 : imageType(header) !== type) throw new Error();
    return {
      fileName: path.basename(file), size, type, handle,
      stream: () => handle.createReadStream({ start: 0, end: size - 1, autoClose: false }),
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function withFile(relative, apk, send) {
  const dir = process.env.SEEKERHUB_UPLOAD_DIR;
  if (!dir) throw new PublicError("UPLOAD_DISABLED", "Définir SEEKERHUB_UPLOAD_DIR pour envoyer des fichiers.");
  const file = await inspectFile(dir, relative, apk).catch(() => {
    throw new PublicError("INVALID_FILE", "Fichier refusé : vérifier chemin relatif, format et taille.");
  });
  try {
    return await send(file);
  } finally {
    await file.handle.close();
  }
}

export function uploadTarget(raw, origin) {
  const url = new URL(raw);
  if (url.username || url.password || url.hash) throw new Error();
  if (origin === originFor()) {
    if (url.protocol !== "https:" || url.port || !/^[a-z0-9.-]+\.r2\.cloudflarestorage\.com$/.test(url.hostname) ||
        !url.searchParams.get("X-Amz-Signature")) throw new Error();
  } else {
    // A development server can only return a loopback MinIO target.
    if (originFor(url.origin) !== url.origin || url.protocol !== "http:") throw new Error();
  }
  return url;
}

export function uploadImage(api, { filePath, ...fields }, signal) {
  return withFile(filePath, false, file => api.postImage(fields, file, signal));
}

export function uploadBuild(api, { filePath, ...fields }, signal) {
  return withFile(filePath, true, async file => {
    const { sessionId, uploadUrl } = await api.post("start_upload", {
      ...fields, fileName: file.fileName, fileSize: file.size,
    }, signal);
    if (typeof sessionId !== "string" || !/^[\w.-]{1,256}$/.test(sessionId)) throw new Error();
    const url = uploadTarget(uploadUrl, api.origin);
    const response = await fetch(url, {
      method: "PUT", redirect: "error", duplex: "half",
      headers: { "Content-Type": APK, "Content-Length": String(file.size) },
      body: file.stream(),
      signal: AbortSignal.any([signal, AbortSignal.timeout(30 * 60_000)]),
    });
    await response.body?.cancel();
    if (!response.ok) throw new PublicError("PUT_FAILED", "Transfert refusé par le stockage.");

    const retry = { projectId: fields.projectId, sessionId };
    try {
      return await api.post("finalize_upload", retry, signal);
    } catch (error) {
      const problem = error instanceof PublicError ? error :
        new PublicError("FINALIZE_FAILED", "Finalisation non confirmée.");
      problem.retry = retry;
      throw problem;
    }
  });
}
