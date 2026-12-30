import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import path from "node:path";
import { originFor, PublicError, UploadApproval } from "./api.mjs";
import { imageType, MAX_IMAGE } from "./images.mjs";

const APK = "application/vnd.android.package-archive";
const MAX_APK = 5 * 1024 ** 3;
const types = new Map([
  [".apk", APK], [".png", "image/png"], [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"], [".webp", "image/webp"],
]);
const sensitive = /(?:^|[_. -])(?:env|secrets?|credentials?|tokens?|passwords?|id_rsa|keystore|jks|pem|key|p12|pfx|wallet|seed|private[-_ ]?key)(?:$|[_. -])/i;
const device = /^(?:con|prn|aux|nul|com[\d\u00b9\u00b2\u00b3]|lpt[\d\u00b9\u00b2\u00b3]) *(?:\.|$)/i;
const reserved = /^\.sh-[a-f0-9]{32}$/;
const proofs = ".sh-reserved";

function safeName(name) {
  return name && name.trim() === name && !name.startsWith(".") &&
    !/[\\/:<>?"*|\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]|[.]$/u.test(name) &&
    !sensitive.test(name) && !device.test(name);
}

function fileType(name, apk) {
  const type = types.get(path.extname(name).toLowerCase());
  return type && (type === APK) === apk ? type : undefined;
}

async function access(api, projectId, kind, signal) {
  const { mode, scopes, projectId: limit, expiresAt } = await api.getConnection(signal);
  if (mode === "READ_ONLY") throw new PublicError("READ_ONLY", "This connection cannot upload files.");
  if (!scopes.includes(kind === "APK" ? "builds" : "images") || (limit !== null && limit !== projectId) ||
      (expiresAt !== null && !(Date.parse(expiresAt) > Date.now()))) {
    throw new PublicError("ACCESS_DENIED", "Check the connection's project, upload permissions and expiration.");
  }
  if (!api.uploadDir) throw new PublicError("UPLOAD_DISABLED", "Set SEEKERHUB_UPLOAD_DIR to enable file uploads.");
  // An unrestricted grant is not proof of ownership. list_apps may be truncated.
  if (limit === null && (await api.post("list_builds", { projectId }, signal)).projectId !== projectId) {
    throw new PublicError("ACCESS_DENIED", "Project access could not be verified.");
  }
  return mode;
}

async function uploadRoot(dir) {
  const root = path.resolve(dir);
  const volume = path.parse(root).root;
  if (!dir.trim() || root === volume) throw new Error();
  let current = volume;
  for (const part of root.slice(volume.length).split(path.sep)) {
    current = path.join(current, part);
    if (!(await lstat(current)).isDirectory()) throw new Error();
  }
  const actual = await realpath(root);
  if (path.relative(root, actual) !== "") throw new Error();
  return actual;
}

async function directory(dir) {
  const stat = await lstat(dir, { bigint: true });
  if (!stat.isDirectory() || await realpath(dir) !== dir) throw new Error();
  return stat;
}

async function binding(api, root, folder, projectId, kind, name) {
  const dir = path.join(root, folder);
  const stat = await directory(dir);
  const tag = api.localTag("reserve", dir, String(stat.dev), String(stat.ino), projectId, kind, name);
  const state = path.join(dir, proofs);
  await directory(state);
  return path.join(state, ".bind-" + tag);
}

// Empty files only. Never read or overwrite a pre-existing marker.
async function checkMarker(file) {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size !== 0) throw new Error();
}

async function mark(file) {
  try {
    const handle = await open(file, "wx", 0o600);
    await handle.close();
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    await checkMarker(file);
  }
}

export async function reserveUpload(api, { projectId, kind, fileName }, signal) {
  if (!safeName(fileName) || !fileType(fileName, kind === "APK")) {
    throw new PublicError("INVALID_FILE", "Provide a safe basename with an extension matching the upload kind.");
  }
  await access(api, projectId, kind, signal);
  try {
    const root = await uploadRoot(api.uploadDir);
    const relativeDir = ".sh-" + randomBytes(16).toString("hex");
    const dir = path.join(root, relativeDir);
    // Non-recursive creation is exclusive even across independent stdio processes.
    await mkdir(dir, { mode: 0o700 });
    await directory(dir);
    await mkdir(path.join(dir, proofs), { mode: 0o700 });
    await mark(await binding(api, root, relativeDir, projectId, kind, fileName));
    return { projectId, kind, relativeDir, filePath: relativeDir + "/" + fileName };
  } catch {
    throw new PublicError("RESERVATION_FAILED", "Use an existing, writable, dedicated upload directory without links.");
  }
}

async function inspectFile(api, relative, projectId, kind) {
  const [folder, name, extra] = relative.split("/");
  if (!reserved.test(folder) || !safeName(name) || extra !== undefined) throw new Error();
  const apk = kind === "APK";
  const type = fileType(name, apk);
  if (!type) throw new Error();
  const root = await uploadRoot(api.uploadDir);
  const file = path.join(root, folder, name);
  async function checkPath() {
    await checkMarker(await binding(api, root, folder, projectId, kind, name));
    const stat = await lstat(file, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n || await realpath(file) !== file) throw new Error();
    return stat;
  }
  const before = await checkPath();

  // Validate and stream the same descriptor, even if the filename is replaced.
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = await handle.stat({ bigint: true });
    const size = Number(stat.size);
    async function verify() {
      if (await uploadRoot(api.uploadDir) !== root) throw new Error();
      const current = await checkPath();
      if (current.dev !== stat.dev || current.ino !== stat.ino || current.size !== stat.size ||
          current.mtimeNs !== stat.mtimeNs || current.ctimeNs !== stat.ctimeNs) throw new Error();
    }
    if (!stat.isFile() || before.dev !== stat.dev || before.ino !== stat.ino || stat.nlink !== 1n ||
        !size || size > (apk ? MAX_APK : MAX_IMAGE)) throw new Error();
    await verify();
    const header = Buffer.alloc(12);
    await handle.read(header, 0, header.length, 0);
    if (apk ? header.readUInt32BE() !== 0x504b0304 : imageType(header) !== type) throw new Error();
    return {
      fileName: name, size, type, handle, verify,
      approvalMarker: (id, payload) => path.join(root, folder,
        ".sh-ask-" + api.localTag("approval", file, id, payload)),
      stream: () => handle.createReadStream({ start: 0, end: size - 1, autoClose: false }),
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function digest(file, signal) {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of file.stream()) {
    signal.throwIfAborted();
    bytes += chunk.length;
    hash.update(chunk);
  }
  if (bytes !== file.size) throw new PublicError("INVALID_FILE", "File size changed during hashing.");
  return hash.digest("hex");
}

async function verify(file) {
  await file.verify().catch(() => {
    throw new PublicError("INVALID_FILE", "The file or its reservation changed. Check the original upload.");
  });
}

async function upload(api, { filePath, approvalId, ...fields }, signal, apk) {
  const kind = apk ? "APK" : fields.kind;
  const mode = await access(api, fields.projectId, kind, signal);
  if (approvalId && mode !== "ASK") throw new PublicError("INVALID_INPUT", "Only ASK uploads accept approvalId.");
  const file = await inspectFile(api, filePath, fields.projectId, kind).catch(() => {
    throw new PublicError("INVALID_FILE", "Use the exact filePath from reserve_upload for this project and kind. Check file format and size.");
  });
  try {
    const metadata = { ...fields, fileName: file.fileName, fileSize: file.size };
    if (mode === "ASK") {
      if (approvalId) {
        const action = await api.post("get_action", { actionId: approvalId }, signal);
        if (action.actionId !== approvalId || action.tool !== "prepare_upload" || action.status !== "APPROVED") {
          throw new PublicError("UPLOAD_APPROVAL_REQUIRED", "Check get_action. Only an approved upload can resume.");
        }
      }
      const payload = { ...metadata, kind, sha256: await digest(file, signal) };
      await verify(file);
      if (!approvalId) {
        const response = await api.post("prepare_upload", payload, signal);
        const pending = new UploadApproval(response, api.origin);
        await verify(file);
        await mark(file.approvalMarker(pending.actionId, payload)).catch(() => {
          throw new PublicError("APPROVAL_SAVE_FAILED", "Review requested but local verification could not be saved. Check folder permissions and prepare again.");
        });
        return pending;
      }
      await checkMarker(file.approvalMarker(approvalId, payload)).catch(() => {
        throw new PublicError("UPLOAD_APPROVAL_MISMATCH", "Local approval missing or file or arguments changed. Prepare again without approvalId.");
      });
    }
    if (!apk) return await api.postImage(fields, file, signal, approvalId);
    const { sessionId, uploadUrl } = await api.post("start_upload", metadata, signal, approvalId);
    if (typeof sessionId !== "string" || !/^[\w.-]{1,256}$/.test(sessionId)) throw new Error();
    const url = uploadTarget(uploadUrl, api.origin);
    await verify(file);
    const response = await fetch(url, {
      method: "PUT", redirect: "error", duplex: "half",
      headers: { "Content-Type": APK, "Content-Length": String(file.size) },
      body: file.stream(),
      signal: AbortSignal.any([signal, AbortSignal.timeout(30 * 60_000)]),
    });
    await response.body?.cancel();
    if (!response.ok) throw new PublicError("PUT_FAILED", "Storage rejected the upload.");

    const retry = { projectId: fields.projectId, sessionId };
    try {
      return await api.post("finalize_upload", retry, signal);
    } catch (error) {
      const problem = error instanceof PublicError ? error :
        new PublicError("FINALIZE_FAILED", "Finalization was not confirmed.");
      problem.retry = retry;
      throw problem;
    }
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

export function uploadImage(api, input, signal) {
  return upload(api, input, signal, false);
}

export function uploadBuild(api, input, signal) {
  return upload(api, input, signal, true);
}
