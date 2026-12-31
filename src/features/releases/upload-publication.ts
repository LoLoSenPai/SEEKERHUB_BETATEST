import type { PublishReleaseInput } from "./publish-input";

export type Stage = "reserving" | "uploading" | "validating" | "publishing";
type Progress = (stage: Stage, percent?: number) => void;

export class ReplaceApkError extends Error {}

export class VersionCodeConflict extends Error {
  constructor(message: string, readonly inTrash: boolean) {
    super(message);
  }
}

function putApk(url: string, file: File, contentType: string, report: Progress) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-type", contentType);
    xhr.upload.onprogress = event => {
      if (event.lengthComputable) report("uploading", Math.round(event.loaded / event.total * 100));
    };
    xhr.onload = () => xhr.status >= 200 && xhr.status < 300
      ? resolve() : reject(new Error("Storage rejected the upload. Please try again."));
    xhr.onerror = () => reject(new Error("Upload interrupted. Check your connection and try again."));
    xhr.timeout = 20 * 60 * 1000;
    xhr.ontimeout = () => reject(new Error("Upload timed out. Please try again on a faster connection."));
    xhr.send(file);
  });
}

async function post(path: string, body?: unknown) {
  const response = await fetch(path, {
    method: "POST",
    ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => null);
  return { response, data, error: data?.issues?.[0]?.message ?? data?.error };
}

export async function publishDraft(releaseId: string, input: PublishReleaseInput) {
  const { response, data, error } = await post(`/api/releases/${releaseId}/publish`, input);
  if (!response.ok || typeof data?.redirectTo !== "string") {
    throw new Error(error ?? "Publication could not be confirmed. Retry or open the saved release.");
  }
  return data.redirectTo as string;
}

// Keep the confirmed payload together with its checkpoints. A lost response must
// never turn a retry into a second draft or a publication with different rules.
export function createPublication(projectId: string, file: File, input: PublishReleaseInput) {
  let sessionId: string | null = null;
  let releaseId: string | null = null;
  let locked = false;
  return {
    get sessionId() { return sessionId; },
    get releaseId() { return releaseId; },
    async run(report: Progress) {
      if (locked) return;
      locked = true;
      try {
        if (!sessionId) {
          report("reserving");
          const contentType = file.type || "application/vnd.android.package-archive";
          const { response, data, error } = await post("/api/uploads/releases", {
            projectId, fileName: file.name, fileSize: file.size, contentType,
            draft: {
              projectId, versionName: "manifest-source-of-truth", versionCode: 1,
              changelog: input.changelog, accessPolicy: input.accessPolicy, invitation: input.invitation,
            },
          });
          if (!response.ok || typeof data?.sessionId !== "string" || !data.sessionId || typeof data.uploadUrl !== "string" || !data.uploadUrl) {
            throw new Error(error ?? "Unable to reserve storage. Please try again.");
          }
          report("uploading", 0);
          await putApk(data.uploadUrl, file, contentType, report);
          sessionId = data.sessionId;
        }
        if (!releaseId) {
          report("validating");
          const { response, data, error } = await post(`/api/uploads/releases/${sessionId}/finalize`);
          const finalizedId: unknown = data?.releaseId;
          if (!response.ok || typeof finalizedId !== "string" || !finalizedId) {
            if (response.status === 409 && (data?.code === "VERSION_CODE_IN_TRASH" || data?.code === "VERSION_CODE_IN_USE")) {
              throw new VersionCodeConflict(error, data.code === "VERSION_CODE_IN_TRASH");
            }
            if (response.status === 422 ||
                (response.status === 400 && ["INVALID_APK_TYPE", "UPLOAD_SIZE_MISMATCH"].includes(data?.code)) ||
                (response.status === 409 && ["ANDROID_PACKAGE_MISMATCH", "UPLOAD_DIGEST_MISMATCH"].includes(data?.code))) {
              sessionId = null;
              throw new ReplaceApkError(error ?? "This APK could not be validated. Choose another signed release APK.");
            }
            if ([400, 404, 410, 413].includes(response.status)) sessionId = null;
            throw new Error(error ?? "APK validation could not finish. Please try again.");
          }
          releaseId = finalizedId;
        }
        report("publishing");
        return await publishDraft(releaseId, input);
      } catch (error) {
        // A rejected file must never start another reservation on this attempt.
        locked = error instanceof ReplaceApkError;
        throw error;
      }
    },
  };
}
