import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as webStart } from "@/app/api/uploads/releases/route";
import { POST as webFinalize } from "@/app/api/uploads/releases/[sessionId]/finalize/route";
import { AppError } from "@/src/lib/errors";
import { readInvitationDraft } from "@/src/features/releases/publication-context";
import { publishReleaseInputSchema } from "@/src/features/releases/publish-input";
import { copyPolicy } from "@/src/features/releases/release-wizard";
import { aiUpload } from "./uploads";
import { prepareUploadReview } from "./upload-approval";

const db = vi.hoisted(() => ({
  aiAction: { findFirst: vi.fn(), updateMany: vi.fn() },
  projectMedia: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  $queryRaw: vi.fn(),
  appProject: { findFirst: vi.fn(), update: vi.fn() },
  builderProfile: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  releaseUploadSession: {
    count: vi.fn(), create: vi.fn(), findFirst: vi.fn(), findUniqueOrThrow: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn(),
  },
  release: { count: vi.fn(), create: vi.fn() },
  buildAsset: { create: vi.fn(), findUnique: vi.fn() },
  accessPolicy: { create: vi.fn() },
  storageDeletionTask: { upsert: vi.fn(), deleteMany: vi.fn(), delete: vi.fn() },
  auditLog: { create: vi.fn() },
}));
const mocks = vi.hoisted(() => ({
  sign: vi.fn(), inspect: vi.fn(), head: vi.fn(), download: vi.fn(), put: vi.fn(),
  auth: vi.fn(), rate: vi.fn(), store: vi.fn(), normalize: vi.fn(),
  reserveMedia: vi.fn(), putMedia: vi.fn(), queue: vi.fn(),
}));
vi.mock("@/src/lib/db", () => ({ prisma: { ...db, $transaction: (fn: (tx: typeof db) => unknown) => fn(db) } }));
vi.mock("@/src/lib/session", () => ({ requireBuilderApiSession: mocks.auth }));
vi.mock("@/src/lib/rate-limit", () => ({ consumeRateLimit: mocks.rate, RATE_LIMITS: { upload: { limit: 10 } } }));
vi.mock("@/src/lib/apk", () => ({
  assertApkName: vi.fn(), sanitizeObjectName: (name: string) => name, inspectApkFile: mocks.inspect,
}));
vi.mock("@/src/lib/storage/s3", () => ({
  createSignedUploadUrl: mocks.sign, downloadObjectToFile: mocks.download, uploadInspectedApk: mocks.put,
  headObject: mocks.head, getBucketName: () => "private",
}));
vi.mock("@/src/lib/storage/project-media", () => ({ uploadNormalizedMedia: mocks.putMedia }));
vi.mock("@/src/features/project-media/service", () => ({
  storeProjectMedia: mocks.store, reserveMediaQuota: mocks.reserveMedia, lockOwnedMediaProject: vi.fn(),
  hasApprovedMediaReference: vi.fn(), queueMediaDeletion: mocks.queue,
}));
vi.mock("@/src/features/project-media/normalize", () => ({ normalizeProjectMedia: mocks.normalize }));
vi.mock("@/src/lib/logger", () => ({ logger: { error: vi.fn() } }));

const projectId = "cm12345678901234567890123";
const other = "cm12345678901234567890124";
const sessionId = "cm12345678901234567890125";
const grant = { id: "connection", mode: "LEGACY", userId: "owner", projectId };
const project = { id: projectId, name: "Sample", ownerId: "owner", deletedAt: null, publisherName: "Studio", androidPackageName: "org.app" };
const start = { projectId, fileName: "build.apk", fileSize: 123, changelog: " Test login " };
const finalize = { projectId, sessionId };
const metadata = {
  packageName: "org.app", versionName: "2.0", versionCode: 42, fileSizeBytes: 123n,
  detectedMimeType: "application/vnd.android.package-archive", sha256Checksum: "checksum", hasApkSignature: true,
};
const result = { projectId, releaseId: "release", versionName: "2.0", versionCode: 42, packageName: "org.app" };
const session = db.releaseUploadSession;

function post(tool: string, input: unknown, scope: string | null = projectId) {
  return aiUpload(tool, new Request("https://example.test/api/ai/" + tool, {
    method: "POST", body: JSON.stringify(input),
    headers: { "content-type": "application/json", "x-user-id": "forged", "x-project-id": other },
  }), { ...grant, projectId: scope });
}

beforeEach(() => {
  vi.resetAllMocks();
  db.appProject.findFirst.mockResolvedValue(project);
  db.projectMedia.findMany.mockResolvedValue([]);
  db.builderProfile.updateMany.mockResolvedValue({ count: 1 });
  db.builderProfile.findUnique.mockResolvedValue({
    status: "ACTIVE", maxApkBytes: 200n, maxStorageBytes: 500n, reservedStorageBytes: 0n, usedStorageBytes: 0n, maxStoredReleases: 2,
  });
  db.release.count.mockResolvedValue(0);
  session.count.mockResolvedValue(0);
  session.create.mockImplementation(({ data }) => ({ ...data, id: sessionId }));
  session.updateMany.mockResolvedValue({ count: 1 });
  session.findUniqueOrThrow.mockResolvedValue({ reservedBytes: 246n });
  db.release.create.mockResolvedValue({ id: "release" });
  mocks.sign.mockResolvedValue("https://storage.test/signed");
  mocks.inspect.mockResolvedValue(metadata);
  mocks.head.mockRejectedValue({ $metadata: { httpStatusCode: 404 } });
});

describe("MCP APK upload", () => {
  it.each([
    { visibility: undefined, category: undefined, requireLinkedWallet: true, requireVerifiedSeeker: false },
    { visibility: "PRIVATE", category: undefined, requireLinkedWallet: false, requireVerifiedSeeker: true },
    { visibility: "UNLISTED", category: undefined, requireLinkedWallet: false, requireVerifiedSeeker: false },
    { visibility: "PUBLIC", category: "GAMES", requireLinkedWallet: false, requireVerifiedSeeker: true },
  ])("round-trips the $visibility audience into a publishable draft, never publishing", async options => {
    const expiresAt = "2099-01-01T04:00:00+02:00";
    const response = await post("start_upload", { ...start, ...options, testingFocus: " Login ", maxUses: 5, expiresAt });
    expect(await response.json()).toEqual({ sessionId, uploadUrl: "https://storage.test/signed" });
    expect(mocks.rate).toHaveBeenCalledWith(expect.objectContaining({ action: "release.upload", userId: "owner" }));
    expect(mocks.sign).toHaveBeenCalledWith(expect.objectContaining({ contentLength: 123, contentType: metadata.detectedMimeType }));
    const { data } = session.create.mock.calls[0][0];
    expect(data).toMatchObject({ projectId, userId: "owner", reservedBytes: 246n });
    session.findFirst.mockResolvedValue({ ...data, id: sessionId, project });
    expect(await (await post("finalize_upload", finalize)).json()).toEqual(result);
    const draft = db.release.create.mock.calls[0][0].data;
    expect(draft).toMatchObject({ projectId, status: "DRAFT", changelog: "Test login", versionName: "2.0", versionCode: 42 });
    const open = options.visibility === "PUBLIC" || options.visibility === "UNLISTED";
    const saved = readInvitationDraft(draft.invitationDraft);
    expect(saved).toEqual({ testerGroupId: null, invitation: {
      scope: "release", maxUses: 5, expiresAt: "2099-01-01T02:00:00.000Z",
      ...(open ? { beta: { mode: options.visibility, category: options.category ?? "OTHER", publisherName: "Studio", testingFocus: "Login" } } : {}),
    } });
    const policy = db.accessPolicy.create.mock.calls[0][0].data;
    const accessPolicy = copyPolicy({ ...policy, walletEntries: policy.walletEntries.create });
    expect(accessPolicy).toEqual({
      requireInviteAcceptance: !open, testerGroupId: null, walletAllowlist: [], allowPreviousReleases: false,
      requireSolanaMobile: false, requireLinkedWallet: options.requireLinkedWallet || options.requireVerifiedSeeker,
      requireVerifiedSeeker: options.requireVerifiedSeeker,
    });
    expect(publishReleaseInputSchema.safeParse({ changelog: draft.changelog, invitation: saved?.invitation, accessPolicy }).success).toBe(true);
    expect(db.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ actorUserId: "owner", action: "release.draft_created" }) });
    expect(mocks.auth).not.toHaveBeenCalled();
  });

  it("rejects foreign scopes, unknown fields and invalid audiences before reserving", async () => {
    expect((await post("start_upload", { ...start, projectId: other })).status).toBe(403);
    expect((await post("finalize_upload", { ...finalize, projectId: other })).status).toBe(403);
    for (const fields of [
      { fileName: "bad.zip" }, { fileSize: -1 }, { accessPolicy: {} }, { userId: "forged" }, { maxUses: 0 },
      { visibility: "PUBLIC", testingFocus: "Login" }, { visibility: "UNLISTED" },
      { expiresAt: "2000-01-01T00:00:00Z" }, { expiresAt: "tomorrow" },
    ]) expect((await post("start_upload", { ...start, ...fields })).status).toBe(400);
    expect(session.findFirst).not.toHaveBeenCalled();
    expect(session.create).not.toHaveBeenCalled();
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it("enforces owner, quota and rate before signing; does not expose storage errors", async () => {
    db.appProject.findFirst.mockResolvedValueOnce(null);
    expect((await post("start_upload", start, null)).status).toBe(404);
    expect(db.appProject.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { ownerId: "owner", id: projectId, deletedAt: null } }));
    expect((await post("start_upload", { ...start, fileSize: 201 })).status).toBe(413);
    mocks.rate.mockRejectedValueOnce(new AppError("Slow down", 429));
    expect((await post("start_upload", start)).status).toBe(429);
    expect(mocks.sign).not.toHaveBeenCalled();
    mocks.sign.mockRejectedValueOnce(new Error("private storage key"));
    session.findUnique.mockResolvedValue({ id: sessionId, projectId, expiresAt: new Date() });
    const response = await post("start_upload", start);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private storage key");
    expect(session.findUnique).toHaveBeenCalledWith({ where: { id: sessionId } });
  });

  it("requires the exact owned project even for account-wide grants and completed sessions", async () => {
    const done = { id: sessionId, projectId, userId: "owner", project, completedAt: new Date() };
    for (const change of [{ projectId: other }, { userId: "other" }, { project: { ...project, ownerId: "other" } }]) {
      session.findFirst.mockResolvedValueOnce({ ...done, ...change });
      expect((await post("finalize_upload", finalize, null)).status).toBe(404);
    }
    expect(session.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: sessionId, projectId, userId: "owner", project: { ownerId: "owner", deletedAt: null } },
    }));
    expect(db.buildAsset.findUnique).not.toHaveBeenCalled();
    session.findFirst.mockResolvedValue(done);
    const release = { ...metadata, projectId, project, createdById: "owner" };
    for (const change of [{ projectId: other }, { createdById: "other" }, { project: { ...project, ownerId: "other" } }]) {
      db.buildAsset.findUnique.mockResolvedValueOnce({ ...metadata, releaseId: "foreign", release: { ...release, ...change } });
      expect((await post("finalize_upload", finalize)).status).toBe(410);
    }
    // A replay can follow publication. Return the same identifiers, not a stale DRAFT status.
    db.buildAsset.findUnique.mockResolvedValue({ ...metadata, releaseId: "release", release: { ...release, status: "PUBLISHED" } });
    expect(await (await post("finalize_upload", finalize)).json()).toEqual(result);
    expect(db.release.create).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
    expect(db.builderProfile.update).not.toHaveBeenCalled();
  });

  it("checks the draft before claiming, and the release again after losing a concurrent claim", async () => {
    await post("start_upload", start);
    const { data } = session.create.mock.calls[0][0];
    const upload = { ...data, id: sessionId, project };
    session.findFirst.mockResolvedValueOnce({ ...upload, draftJson: { ...data.draftJson, projectId: other } });
    expect((await post("finalize_upload", finalize)).status).toBe(400);
    expect(session.updateMany).not.toHaveBeenCalled();
    session.findFirst.mockResolvedValue(upload);
    session.updateMany.mockResolvedValue({ count: 0 });
    session.findUnique.mockResolvedValue({ ...upload, completedAt: new Date() });
    db.buildAsset.findUnique.mockResolvedValue({ release: { projectId: other, createdById: "owner", project } });
    expect((await post("finalize_upload", finalize)).status).toBe(410);
    expect(session.findUnique).toHaveBeenCalledWith({ where: { id: sessionId, projectId, userId: "owner" } });
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it("never substitutes identity headers for a web session", async () => {
    mocks.auth.mockRejectedValue(new AppError("Authentication required", 401));
    const request = new Request("https://example.test/api/uploads/releases", {
      method: "POST", headers: { "x-user-id": "owner", "x-project-id": projectId },
    });
    expect((await webStart(request)).status).toBe(401);
    expect((await webFinalize(request, { params: Promise.resolve({ sessionId }) })).status).toBe(401);
    expect(mocks.auth).toHaveBeenCalledTimes(2);
    expect(mocks.rate).not.toHaveBeenCalled();
    expect(session.findFirst).not.toHaveBeenCalled();
  });
});

describe("MCP project images", () => {
  function image(kind: string, type = "image/png", size = "3", id = projectId) {
    const url = new URL("https://example.test/api/ai/upload_image");
    url.search = new URLSearchParams({ projectId: id, kind, replaceId: "original" }).toString();
    return new Request(url, {
      method: "POST", body: "abc", headers: { "content-type": type, "content-length": size, "x-user-id": "forged" },
    });
  }

  it.each([["ICON", "image/png"], ["BANNER", "image/jpeg"], ["SCREENSHOT", "image/webp"]])(
    "normalizes and replaces %s using the profile service without returning signed URLs", async (kind, type) => {
      const normalized = { data: Buffer.from("webp"), width: 512, height: 512 };
      mocks.normalize.mockResolvedValue(normalized);
      mocks.store.mockResolvedValue({ ...normalized, kind, id: "new", position: 0, url: "signed", storageKey: "private" });
      const response = await aiUpload("upload_image", image(kind, type), grant);
      expect(await response.json()).toEqual({ projectId, mediaId: "new", kind, width: 512, height: 512, position: 0 });
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(mocks.rate).toHaveBeenCalledWith(expect.objectContaining({ action: "project-media.write", userId: "owner", limit: 30 }));
      expect(mocks.normalize).toHaveBeenCalledWith(Buffer.from("abc"), kind);
      expect(mocks.store).toHaveBeenCalledWith({ ...normalized, userId: "owner", projectId, kind, replaceId: "original" });
      expect(mocks.auth).not.toHaveBeenCalled();
    },
  );

  it("adds a screenshot without a replacement and preserves storage quota failures", async () => {
    const add = () => aiUpload("upload_image", new Request(
      "https://example.test/api/ai/upload_image?projectId=" + projectId + "&kind=SCREENSHOT",
      { method: "POST", body: "abc", headers: { "content-type": "image/png", "content-length": "3" } },
    ), { ...grant, projectId: null });
    const normalized = { data: Buffer.from("webp"), width: 480, height: 900 };
    mocks.normalize.mockResolvedValue(normalized);
    mocks.store.mockResolvedValue({ ...normalized, kind: "SCREENSHOT", id: "added", position: 2 });
    expect(await (await add()).json()).toMatchObject({ projectId, mediaId: "added", position: 2 });
    expect(mocks.store).toHaveBeenCalledWith({ ...normalized, userId: "owner", projectId, kind: "SCREENSHOT" });
    mocks.store.mockRejectedValueOnce(new AppError("Full", 413, "PROJECT_MEDIA_QUOTA_EXCEEDED"));
    const response = await add();
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ code: "PROJECT_MEDIA_QUOTA_EXCEEDED" });
  });

  it("checks scope, ownership and limits before reading the binary body", async () => {
    const foreign = image("ICON", "image/png", "3", other);
    expect((await aiUpload("upload_image", foreign, grant)).status).toBe(403);
    expect(foreign.bodyUsed).toBe(false);
    expect(db.appProject.findFirst).not.toHaveBeenCalled();
    const denied = image("ICON");
    db.appProject.findFirst.mockResolvedValueOnce(null);
    expect((await aiUpload("upload_image", denied, grant)).status).toBe(404);
    expect(denied.bodyUsed).toBe(false);
    expect((await aiUpload("upload_image", image("ICON", "image/svg+xml"), grant)).status).toBe(415);
    expect((await aiUpload("upload_image", image("ICON", "image/png", "4000000"), grant)).status).toBe(413);
    expect((await aiUpload("upload_image", image("OTHER"), grant)).status).toBe(400);
    expect(mocks.normalize).not.toHaveBeenCalled();
    expect(mocks.store).not.toHaveBeenCalled();
  });
});

const ask = { ...grant, mode: "ASK" };
const approvalId = "cm12345678901234567890126";
const approvedHeader = { "X-SeekerHub-Approval": approvalId };
const apk = { ...start, kind: "APK", sha256: "ab".repeat(32) };
const png = Buffer.from("89504e470d0a1a0a00", "hex");
const icon = {
  projectId, kind: "ICON", fileName: "icon.png", fileSize: png.length,
  sha256: createHash("sha256").update(png).digest("hex"),
};

function reverseKeys(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reverseKeys(v)]));
}

describe("ASK upload consent", () => {
  it.each([
    { ...apk, sha256: apk.sha256.toUpperCase(), testingFocus: "Login" },
    { ...apk, visibility: "UNLISTED", requireVerifiedSeeker: true, testingFocus: " Login ", expiresAt: "2099-01-01T04:00:00+02:00" },
    { ...apk, visibility: "PUBLIC", category: "GAMES", testingFocus: " Login ", publisherName: " My Studio " },
    icon, { ...icon, kind: "SCREENSHOT", replaceId: "old" },
  ])("has stable JSON and fingerprint after a JSONB round trip: $kind", async value => {
    db.projectMedia.findMany.mockResolvedValue([{ id: "old", position: 0, status: "READY" }]);
    const first = await prepareUploadReview(value, ask);
    const second = await prepareUploadReview(reverseKeys(JSON.parse(JSON.stringify(first.data))), ask);
    const fingerprint = ({ data, fields }: typeof first) => createHash("sha256")
      .update(JSON.stringify({ tool: "prepare_upload", data, review: { fields } })).digest("hex");
    expect(fingerprint(second)).toEqual(fingerprint(first));
    expect(first.fields).toMatchObject({
      App: project.name, File: value.fileName, Size: value.fileSize + " bytes", "SHA-256": value.sha256.toLowerCase(),
    });
    if (value.kind === "APK") {
      expect(first.fields["Release notes"]).toBe("Test login");
      expect(first.fields.Audience).toBeTruthy();
      if ("visibility" in value && value.visibility === "UNLISTED") {
        expect(first.fields).toMatchObject({
          Publisher: "Studio", Category: "OTHER", Audience: "Verified Seeker Genesis Token",
          Deadline: "2099-01-01T02:00:00.000Z", "Testing focus": "Login",
        });
      }
    } else expect(first.fields.Change).toBe("Replace image old");
  });

  it("rejects malformed or out-of-scope requests at review time", async () => {
    for (const bad of [
      { ...apk, fileName: "../build.apk" }, { ...icon, fileName: "C:\\icon.png" }, { ...icon, fileName: "app.apk" },
      { ...icon, sha256: "x".repeat(64) }, { ...apk, sha256: "" }, { ...icon, fileSize: 4000000 },
      { ...apk, replaceId: "old" }, { ...icon, changelog: "notes" }, { ...icon, replaceId: "missing" },
      { ...apk, projectId: other }, { ...apk, visibility: "PUBLIC" },
    ]) await expect(prepareUploadReview(bad, ask)).rejects.toThrow();
    db.appProject.findFirst.mockResolvedValueOnce(null);
    await expect(prepareUploadReview(icon, { ...ask, projectId: null })).rejects.toMatchObject({ status: 404 });
  });
});

function apkRequest(input: unknown = start, headers: HeadersInit = approvedHeader, connection = ask) {
  return aiUpload("start_upload", new Request("https://example.test/start", {
    method: "POST", headers, body: JSON.stringify(input),
  }), connection);
}
function finish(connection = ask) {
  return aiUpload("finalize_upload", new Request("https://example.test/finish", {
    method: "POST", body: JSON.stringify(finalize),
  }), connection);
}
function imageRequest(body = png, params = "", headers: HeadersInit = approvedHeader) {
  return aiUpload("upload_image", new Request(`https://example.test/image?projectId=${projectId}&kind=ICON${params}`, {
    method: "POST", body: new Uint8Array(body),
    headers: { "content-type": "image/png", "content-length": String(body.length), ...headers },
  }), ask);
}

async function approve(value: unknown) {
  const { data } = await prepareUploadReview(value, ask);
  const action = {
    id: approvalId, tool: "prepare_upload", projectId, status: "APPROVED", connectionId: ask.id,
    uploadSessionId: null as string | null, payload: reverseKeys(data), updatedAt: new Date(), fingerprint: "review",
    expiresAt: new Date(Date.now() + 60_000),
  };
  function matches(where: Record<string, unknown>) {
    return Object.entries(where).every(([key, expected]) => {
      if (key === "expiresAt") return !expected || action.expiresAt > (expected as { gt: Date }).gt;
      if (key === "connection") return (expected as { userId: string }).userId === ask.userId;
      return action[key as keyof typeof action] === expected;
    });
  }
  db.aiAction.findFirst.mockImplementation(({ where }) => matches(where) ? { ...action } : null);
  db.aiAction.updateMany.mockImplementation(({ where, data }) => {
    if (!matches(where)) return { count: 0 };
    Object.assign(action, data);
    return { count: 1 };
  });
  return action;
}

async function started() {
  const action = await approve(apk);
  expect((await apkRequest()).status).toBe(200);
  expect(action).toMatchObject({ status: "PROCESSING", uploadSessionId: sessionId });
  const { data } = session.create.mock.calls[0][0];
  const draftJson = JSON.parse(JSON.stringify(session.updateMany.mock.calls[0][0].data.draftJson));
  const upload = { ...data, id: sessionId, draftJson, project };
  session.findFirst.mockResolvedValue(upload);
  mocks.inspect.mockResolvedValue({ ...metadata, sha256Checksum: apk.sha256 });
  return { action, upload };
}

describe("ASK upload execution", () => {
  it("keeps the approved binding on a worker outage but consumes it on a definitive rejection", async () => {
    const { action } = await started();
    mocks.inspect.mockRejectedValueOnce(new Error("worker timeout"))
      .mockRejectedValueOnce(new AppError("Sign your APK.", 422, "UNSIGNED_APK"));
    expect((await finish()).status).toBe(503);
    expect(action.status).toBe("PROCESSING");
    expect((await finish()).status).toBe(422);
    expect(action).toMatchObject({ status: "FAILED", payload: {} });
    expect((await finish()).status).toBe(403);
    expect(mocks.put).not.toHaveBeenCalled();
    expect(db.release.create).not.toHaveBeenCalled();
  });

  it("denies missing, foreign, pending, expired and mismatched approvals before reservation", async () => {
    const action = await approve(apk);
    expect((await apkRequest(start, {})).status).toBe(403);
    expect((await imageRequest(png, "", {})).status).toBe(403);
    expect((await apkRequest(start, approvedHeader, { ...ask, id: "another" })).status).toBe(403);
    action.status = "PENDING";
    expect((await apkRequest()).status).toBe(403);
    action.status = "APPROVED";
    for (const change of [{ fileName: "other.apk" }, { fileSize: 124 }, { changelog: "New" }, { maxUses: 2 },
      { requireLinkedWallet: true }, { testingFocus: "Login" }, { visibility: "UNLISTED", testingFocus: "Login" }]) {
      expect((await apkRequest({ ...start, ...change })).status).toBe(409);
    }
    expect((await imageRequest()).status).toBe(409);
    action.expiresAt = new Date(0);
    expect((await apkRequest()).status).toBe(403);
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(session.create).not.toHaveBeenCalled();
    expect(mocks.normalize).not.toHaveBeenCalled();
  });

  it("claims once before signing and refuses to return a URL on binding failure", async () => {
    const action = await approve(apk);
    const results = await Promise.all([apkRequest(), apkRequest()]);
    expect(results.map(r => r.status).sort()).toEqual([200, 403]);
    expect(mocks.sign).toHaveBeenCalledTimes(1);
    expect(action.uploadSessionId).toBe(sessionId);
    await approve(apk);
    session.updateMany.mockResolvedValueOnce({ count: 0 });
    const denied = await apkRequest();
    expect(denied.status).toBe(409);
    expect(await denied.text()).not.toContain("storage.test");
  });

  it("requires the same connection and draft before inspection and before returning a completed retry", async () => {
    const { action, upload } = await started();
    session.findFirst.mockResolvedValueOnce({ ...upload, draftJson: session.create.mock.calls[0][0].data.draftJson });
    expect((await finish()).status).toBe(403);
    session.findFirst.mockResolvedValueOnce({ ...upload, draftJson: { ...upload.draftJson, changelog: "changed" } });
    expect((await finish()).status).toBe(409);
    session.findFirst.mockResolvedValueOnce({ ...upload, project: { ...project, name: "Renamed" } });
    expect((await finish()).status).toBe(409);
    expect((await finish({ ...ask, id: "different" })).status).toBe(403);
    expect((await finish(grant)).status).toBe(403);
    expect(mocks.download).not.toHaveBeenCalled();
    mocks.download.mockRejectedValueOnce(new Error("temporary"));
    expect((await finish()).status).toBe(500);
    expect(action.status).toBe("PROCESSING");
    expect(await (await finish()).json()).toEqual(result);
    expect(action.status).toBe("COMPLETED");
    session.findFirst.mockResolvedValue({ ...upload, completedAt: new Date() });
    db.buildAsset.findUnique.mockResolvedValue({ ...metadata, releaseId: "release",
      release: { ...metadata, projectId, project, createdById: ask.userId } });
    expect((await finish({ ...ask, id: "different" })).status).toBe(403);
    expect(await (await finish()).json()).toEqual(result);
    expect(db.release.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    { change: { sha256Checksum: "00".repeat(32) }, code: "UPLOAD_DIGEST_MISMATCH" },
    { change: { fileSizeBytes: 124n }, code: "UPLOAD_SIZE_MISMATCH" },
    { change: { detectedMimeType: "image/png" }, code: "INVALID_APK_TYPE" },
  ])("rejects $code before writing the immutable APK", async ({ change, code }) => {
    const { action } = await started();
    mocks.inspect.mockResolvedValue({ ...metadata, sha256Checksum: apk.sha256, ...change });
    expect(await (await finish()).json()).toMatchObject({ code });
    expect(action.status).toBe("FAILED");
    expect(mocks.put).not.toHaveBeenCalled();
    expect(db.release.create).not.toHaveBeenCalled();
  });

  it("fails closed when the inspected APK differs, including an immutable recovery", async () => {
    const { action } = await started();
    mocks.head.mockResolvedValueOnce({});
    mocks.inspect.mockResolvedValue(metadata);
    expect((await finish()).status).toBe(409);
    expect(action.status).toBe("FAILED");
    expect((await finish()).status).toBe(403);
    expect(mocks.put).not.toHaveBeenCalled();
    expect(db.release.create).not.toHaveBeenCalled();
  });

  it("rejects an expired approval before inspection", async () => {
    const { action } = await started();
    action.expiresAt = new Date(0);
    expect((await finish()).status).toBe(403);
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it("round trips a beta and blocks a changed publisher default", async () => {
    const options = { visibility: "UNLISTED", testingFocus: " Login ", requireVerifiedSeeker: true };
    await approve({ ...apk, ...options });
    db.appProject.findFirst.mockResolvedValueOnce({ ...project, publisherName: "Changed" });
    expect((await apkRequest({ ...start, ...options })).status).toBe(409);
    expect(mocks.sign).not.toHaveBeenCalled();
    expect((await apkRequest({ ...start, ...options })).status).toBe(200);
  });

  it("binds bytes, MIME and implicit replacements before normalizing or storing", async () => {
    const action = await approve(icon);
    expect((await imageRequest(png, "&replaceId=new")).status).toBe(409);
    expect((await imageRequest(png, "", { ...approvedHeader, "content-type": "image/jpeg" })).status).toBe(409);
    expect((await imageRequest(png.subarray(0, 8))).status).toBe(409);
    db.projectMedia.findMany.mockResolvedValueOnce([{ id: "new", status: "READY", position: 0 }]);
    expect((await imageRequest()).status).toBe(409);
    const changed = Buffer.from(png);
    changed[8]++;
    expect((await imageRequest(changed)).status).toBe(409);
    expect(action.status).toBe("FAILED");
    expect(mocks.normalize).not.toHaveBeenCalled();
    expect(mocks.reserveMedia).not.toHaveBeenCalled();
    expect(mocks.putMedia).not.toHaveBeenCalled();
  });

  it("refuses a concurrent replacement under lock, then permits a fresh single use", async () => {
    const media = { projectId, kind: "ICON", id: "icon", position: 0, replacesId: null, storageKey: "key",
      expiresAt: new Date(Date.now() + 60_000), status: "PENDING", fileSizeBytes: 4n };
    mocks.normalize.mockResolvedValue({ data: Buffer.from("webp"), width: 512, height: 512 });
    mocks.reserveMedia.mockResolvedValue(media);
    db.$queryRaw.mockResolvedValueOnce([{ ...media, replacesId: "new" }]).mockResolvedValue([media]);
    await approve(icon);
    expect((await imageRequest()).status).toBe(409);
    expect(mocks.putMedia).not.toHaveBeenCalled();
    expect(mocks.queue).not.toHaveBeenCalled();
    const action = await approve(icon);
    expect(await (await imageRequest()).json()).toMatchObject({ projectId, mediaId: "icon" });
    expect(action.status).toBe("COMPLETED");
    expect((await imageRequest()).status).toBe(403);
    expect(mocks.putMedia).toHaveBeenCalledExactlyOnceWith("key", Buffer.from("webp"));
  });

  it("keeps FULL independent of approvals", async () => {
    expect((await apkRequest(start, {}, { ...grant, mode: "FULL" })).status).toBe(200);
    expect(db.aiAction.findFirst).not.toHaveBeenCalled();
  });
});
