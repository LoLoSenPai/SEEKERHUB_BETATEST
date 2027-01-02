import { randomBytes, randomUUID } from "node:crypto";
import { reservedLiveId } from "@/src/features/store-feedback/reserved-link";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const integration = process.env.RUN_INTEGRATION_TESTS === "true" ? describe : describe.skip;
let db: typeof import("@/src/lib/db").prisma;
let links: typeof import("@/src/features/store-feedback/links");
let live: typeof import("@/src/features/store-feedback/live");
let catalog: typeof import("@/src/features/store-feedback/catalog");
let connections: typeof import("@/src/features/ai/connections");
let ai: typeof import("@/app/api/ai/[tool]/route").POST;
let access: typeof import("@/src/features/store-feedback/policy").getStoreFeedbackAccess;
let beta: typeof import("@/src/features/projects/queries").getTesterRelease;
const userIds: string[] = [];
const randomAddress = () => bs58.encode(randomBytes(32));
const key = nacl.sign.keyPair();
const wallet = bs58.encode(key.publicKey);
const remote = vi.fn<typeof fetch>();
const sign = (message: string) => bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), key.secretKey));

async function account(role: "owner" | "admin" | "tester") {
  const user = await db.user.create({
    data: {
      email: randomUUID() + "@example.test", name: role, emailVerified: true,
      ...(role !== "tester" && { builderProfile: { create: { isAdmin: role === "admin" } } }),
      sessions: { create: { token: randomUUID(), expiresAt: new Date(Date.now() + 600_000) } },
    },
    include: { sessions: true },
  });
  userIds.push(user.id);
  return { id: user.id, session: user.sessions[0].id };
}

type Actor = Awaited<ReturnType<typeof account>>;
let owner: Actor, admin: Actor, tester: Actor;
let projectId: string;
let appMint: string;
let manifest: ReturnType<typeof newManifest>;
function newManifest() {
  return {
    protocol: 1, packageName: "com.example.app" + randomBytes(8).toString("hex"),
    authority: "metadata_update_authority", versionCode: 14, versionName: "1.3.1", listingMint: randomAddress(),
    apkSha256: "a".repeat(64), certificateSha256: "b".repeat(64),
  };
}
async function project() {
  const result = await db.appProject.create({ data: { ownerId: owner.id, name: "Pilot", slug: randomUUID() } });
  return result.id;
}
function privateBuildFixture() {
  return db.release.create({ data: {
    projectId, createdById: owner.id, versionCode: manifest.versionCode, versionName: manifest.versionName,
    changelog: "Private", accessPolicy: { create: { requireInviteAcceptance: true } },
    buildAsset: { create: {
      storageKey: randomUUID(), bucket: "test", originalFileName: "private.apk",
      contentType: "application/vnd.android.package-archive", fileSizeBytes: 123n, sha256Checksum: manifest.apkSha256,
    } },
  } });
}
async function proof(id = projectId, visibility: "PRIVATE" | "PUBLIC" | "UNLISTED" = "PRIVATE") {
  const { packageName } = manifest;
  const { message, nonce } = await links.beginStoreLink(owner.session, { wallet, appMint, projectId: id, packageName, visibility });
  expect(message).toContain("does not authorize APK distribution");
  expect(message).toContain(({ PUBLIC: "publicly in Explore", PRIVATE: "private feedback only", UNLISTED: "unlisted feedback" })[visibility]);
  return { projectId: id, packageName, nonce, signature: sign(message), visibility };
}
async function submit(id = projectId) {
  return links.submitStoreLink(owner.session, await proof(id));
}
async function approve() {
  const pending = await submit();
  return links.approveStoreLink(admin.session, projectId, pending.revision);
}
function ok(init?: RequestInit) {
  return Response.json({ ...manifest, ...JSON.parse(String(init?.body)), checkedAt: new Date().toISOString() });
}
async function newProjectProof(actor: Actor, visibility: "PRIVATE" | "PUBLIC" | "UNLISTED" = "PRIVATE") {
  const { packageName } = manifest;
  remote.mockImplementationOnce(async (_, init) => {
    const request = JSON.parse(String(init?.body));
    return Response.json({
      wallet, protocol: 1, requestId: request.requestId, partial: false,
      apps: [{ appMint, packageName, name: "Pilot " + packageName, description: "From the Store" }],
    });
  });
  const { message, nonce } = await links.beginStoreImport(actor.session, { wallet, appMint, packageName, visibility });
  expect(message).toContain(({ PUBLIC: "publicly in Explore", PRIVATE: "private feedback only", UNLISTED: "unlisted feedback" })[visibility]);
  return { nonce, signature: sign(message), visibility };
}
const denied = { canDownload: false, canSubmitFeedback: false, canManageFeedback: false };

integration("Store feedback is a separate, revocable channel", () => {
  beforeAll(async () => {
    if (process.env.NODE_ENV === "production") throw new Error("Never run against production");
    for (const name of ["DATABASE_URL", "DIRECT_DATABASE_URL"]) {
      const url = new URL(process.env[name] ?? "https://invalid");
      if (url.hostname !== "127.0.0.1" || !/^postgres(ql)?:$/.test(url.protocol) ||
          !/^\/seekerhub(?:_[a-z0-9_]+)?_test$/.test(url.pathname)) throw new Error("Use with-review-env on disposable PostgreSQL");
    }
    db = (await import("@/src/lib/db")).prisma;
    links = await import("@/src/features/store-feedback/links");
    live = await import("@/src/features/store-feedback/live");
    catalog = await import("@/src/features/store-feedback/catalog");
    connections = await import("@/src/features/ai/connections");
    ai = (await import("@/app/api/ai/[tool]/route")).POST;
    access = (await import("@/src/features/store-feedback/policy")).getStoreFeedbackAccess;
    beta = (await import("@/src/features/projects/queries")).getTesterRelease;
    owner = await account("owner");
    admin = await account("admin");
    tester = await account("tester");
  });
  beforeEach(async () => {
    vi.stubEnv("STORE_IMPORT_ENABLED", "true");
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "true");
    vi.stubEnv("SEEKERHUB_VERIFICATION_SECRET", "c".repeat(64));
    remote.mockReset().mockImplementation(async (_, init) => ok(init));
    vi.stubGlobal("fetch", remote);
    appMint = randomAddress();
    manifest = newManifest();
    projectId = await project();
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  afterAll(async () => {
    if (userIds.length) await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it("creates at most one project per signed import, without pinning a signer or storing an APK", async () => {
    const actor = await account("owner");
    const input = await newProjectProof(actor);
    const where = { ownerId: actor.id };
    expect(await db.appProject.count({ where })).toBe(0);
    await expect(links.submitStoreImport(owner.session, input)).rejects.toMatchObject({ code: "STORE_PROOF_INVALID" });
    const results = await Promise.allSettled([links.submitStoreImport(actor.session, input), links.submitStoreImport(actor.session, input)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const projects = await db.appProject.findMany({ where, include: { storeLink: true, releases: true } });
    expect(projects).toMatchObject([{
      androidPackageName: manifest.packageName, approvedSignerSha256: null, description: "From the Store", releases: [],
      storeLink: { status: "PENDING", appMint },
    }]);
    await expect(links.submitStoreImport(actor.session, input)).rejects.toMatchObject({ code: "STORE_PROOF_INVALID" });
    await expect(links.beginStoreImport(actor.session, { wallet, appMint, packageName: manifest.packageName }))
      .rejects.toMatchObject({ code: "STORE_DUPLICATE" });
  });

  it("leaves no project after a provider failure, invalid signature or a late quota change", async () => {
    const actor = await account("owner");
    const input = await newProjectProof(actor);
    await expect(links.submitStoreImport(actor.session, { ...input, signature: sign("different") }))
      .rejects.toMatchObject({ code: "STORE_PROOF_INVALID" });
    remote.mockRejectedValueOnce(new Error("network"));
    await expect(links.submitStoreImport(actor.session, input)).rejects.toMatchObject({ code: "STORE_UNAVAILABLE" });
    await db.builderProfile.update({ where: { userId: actor.id }, data: { maxProjects: 0 } });
    await expect(links.submitStoreImport(actor.session, input)).rejects.toMatchObject({ code: "PROJECT_QUOTA_EXCEEDED" });
    expect(await db.appProject.count({ where: { ownerId: actor.id } })).toBe(0);
  });

  it("rolls back project creation and intent consumption on an incompatible package pin", async () => {
    const actor = await account("owner");
    const input = await newProjectProof(actor);
    const packageName = manifest.packageName;
    await db.betaPackage.create({ data: { packageName, signerSha256: "d".repeat(64) } });
    try {
      await expect(links.submitStoreImport(actor.session, input)).rejects.toMatchObject({ code: "STORE_CONFLICT" });
      expect(await db.appProject.count({ where: { ownerId: actor.id } })).toBe(0);
      expect(await db.storeImportIntent.count({ where: { nonce: input.nonce } })).toBe(1);
    } finally {
      await db.betaPackage.delete({ where: { packageName } });
    }
  });

  it("prevents self-review and refuses a stale withdrawal after approval", async () => {
    const input = await newProjectProof(admin);
    const imported = await links.submitStoreImport(admin.session, input);
    const link = await db.storeLink.findUniqueOrThrow({ where: { projectId: imported.projectId } });
    await expect(links.approveStoreLink(admin.session, imported.projectId, link.revision))
      .rejects.toMatchObject({ code: "STORE_FORBIDDEN" });
    const reviewer = await account("admin");
    await links.approveStoreLink(reviewer.session, imported.projectId, link.revision);
    expect(await db.auditLog.findFirst({ where: {
      actorUserId: reviewer.id, action: "store.link.approved", targetId: imported.projectId,
    } })).toMatchObject({ metadataJson: { revision: link.revision, reason: null } });
    await expect(links.revokeStoreLink(admin.session, imported.projectId, link.revision))
      .rejects.toMatchObject({ code: "STORE_CONFLICT" });
    expect(await access(db, imported.projectId, tester.session)).toEqual(denied);
    expect(await access(db, imported.projectId, admin.session)).toMatchObject({ canManageFeedback: true });
  });

  it("binds the signed intent to one session, package, project and nonce", async () => {
    const input = await proof();
    const other = await db.session.create({ data: {
      userId: owner.id, token: randomUUID(), expiresAt: new Date(Date.now() + 60_000),
    } });
    await Promise.all([
      links.submitStoreLink(other.id, input),
      links.submitStoreLink(owner.session, { ...input, signature: sign("login") }),
      links.submitStoreLink(owner.session, { ...input, packageName: "com.example.other" }),
      links.submitStoreLink(owner.session, { ...input, projectId: "missing" }),
    ].map(attempt => expect(attempt).rejects.toMatchObject({ code: "STORE_PROOF_INVALID" })));
    expect(remote).not.toHaveBeenCalled();
    const link = await links.submitStoreLink(owner.session, input);
    expect(link.status).toBe("PENDING");
    await expect(links.submitStoreLink(owner.session, input)).rejects.toMatchObject({ code: "STORE_PROOF_INVALID" });
    expect(await access(db, projectId, tester.session)).toEqual(denied);
    await expect(links.approveStoreLink(owner.session, projectId, link.revision)).rejects.toMatchObject({ code: "STORE_FORBIDDEN" });
    const replaced = await submit();
    await expect(links.approveStoreLink(admin.session, projectId, link.revision)).rejects.toMatchObject({ code: "STORE_CONFLICT" });
    expect(replaced.revision).not.toBe(link.revision);
  });

  it.each(["listing", "version"])("requires a fresh manual approval after a compatible %s change", async change => {
    const pending = await submit();
    const original = { ...manifest };
    if (change === "version") {
      Object.assign(manifest, { versionCode: 15, versionName: "1.4", apkSha256: "e".repeat(64) });
    }
    Object.assign(manifest, { listingMint: randomAddress(), verifiedListing: true, listingName: "Updated listing" });
    const revised = await links.approveStoreLink(admin.session, projectId, pending.revision);
    expect(revised).toMatchObject({
      status: "PENDING", isPublic: false, approvedAt: null, approvedBy: null, appMint, wallet,
      versionCode: manifest.versionCode, listingName: "Updated listing", liveId: pending.liveId,
    });
    expect(revised.revision).not.toBe(pending.revision);
    const versions = await db.storeVersion.findMany({ where: { projectId }, orderBy: { versionCode: "asc" } });
    expect(versions).toHaveLength(change === "version" ? 2 : 1);
    if (change === "version") expect(versions[0]).toMatchObject({ versionCode: 14, listingMint: original.listingMint });
    expect(versions.at(-1)).toMatchObject({
      versionCode: manifest.versionCode, listingMint: manifest.listingMint, apkSha256: manifest.apkSha256,
      certificateSha256: original.certificateSha256,
    });
    const audit = { targetId: projectId, actorUserId: admin.id };
    expect(await db.auditLog.count({ where: { ...audit, action: "store.link.revised" } })).toBe(1);
    expect(await db.auditLog.count({ where: { ...audit, action: "store.link.approved" } })).toBe(0);
    expect(await access(db, projectId, owner.session)).toEqual(denied);
    await expect(links.approveStoreLink(admin.session, projectId, pending.revision))
      .rejects.toMatchObject({ code: "STORE_CONFLICT" });
    await expect(links.approveStoreLink(admin.session, projectId, revised.revision))
      .resolves.toMatchObject({ status: "ACTIVE", approvedBy: admin.id, isPublic: false });
  });

  it("never revises a pending request for a different authority, wallet or app mint", async () => {
    const pending = await submit();
    manifest.listingMint = randomAddress();
    const review = () => links.approveStoreLink(admin.session, projectId, pending.revision);
    for (const field of ["appMint", "wallet"]) {
      remote.mockImplementationOnce(async (_, init) => Response.json({
        ...manifest, ...JSON.parse(String(init?.body)), checkedAt: new Date().toISOString(), [field]: randomAddress(),
      }));
      await expect(review()).rejects.toMatchObject({ code: "STORE_UNAVAILABLE" });
    }
    manifest.authority = "collection_authority";
    await expect(review()).rejects.toMatchObject({ code: "STORE_CONFLICT" });
    expect(await db.storeLink.findUniqueOrThrow({ where: { projectId } })).toEqual(pending);
  });

  it.each([
    { packageName: "com.example.other" }, { versionCode: 15, certificateSha256: "d".repeat(64) },
    { apkSha256: "f".repeat(64) }, { versionCode: 13 },
  ])("suspends instead of revising an incompatible pending listing: %j", async change => {
    const pending = await submit();
    const listingMint = manifest.listingMint;
    Object.assign(manifest, change, { listingMint: randomAddress() });
    await expect(links.approveStoreLink(admin.session, projectId, pending.revision)).resolves.toMatchObject({
      status: "SUSPENDED", reason: "IDENTITY_CONFLICT", approvedBy: null, approvedAt: null, isPublic: false,
    });
    expect(await db.storeVersion.findMany({ where: { projectId } })).toMatchObject([{ listingMint, versionCode: 14 }]);
  });

  it("rejects expired intent and an unconfirmed wallet without creating a link", async () => {
    const input = await proof();
    await db.storeLinkChallenge.update({ where: { projectId }, data: { expiresAt: new Date(0) } });
    await expect(links.submitStoreLink(owner.session, input)).rejects.toMatchObject({ code: "STORE_PROOF_INVALID" });
    remote.mockResolvedValueOnce(Response.json({ code: "NOT_AUTHORITY" }, { status: 403 }));
    await expect(submit()).rejects.toMatchObject({ code: "STORE_FORBIDDEN" });
    expect(await db.storeLink.count({ where: { projectId } })).toBe(0);
  });

  it("allows Store feedback but no beta, retest grant, APK storage or package pin", async () => {
    const approved = await approve();
    expect(await access(db, projectId, tester.session)).toEqual(denied);
    await links.setStoreVisibility(owner.session, projectId, approved.revision, "PUBLIC");
    expect(await access(db, projectId, null)).toEqual(denied);
    expect(await access(db, projectId, tester.session)).toEqual({
      canSubmitFeedback: true, canDownload: false, canManageFeedback: false, observedVersionCode: 14,
    });
    expect(await access(db, projectId, owner.session)).toMatchObject({ canManageFeedback: true });
    expect(await db.release.count({ where: { projectId } })).toBe(0);
    expect(await db.betaPackage.findUnique({ where: { packageName: manifest.packageName } })).toBeNull();
    expect(await db.appProject.findUnique({ where: { id: projectId } })).toMatchObject({
      approvedSignerSha256: null, androidPackageName: null,
    });
    const release = await privateBuildFixture();
    const privateBuild = await beta(release.id, tester.id);
    expect(privateBuild?.decision.canDownload ?? false).toBe(false);
    expect(privateBuild?.decision.canSubmitFeedback ?? false).toBe(false);
    expect(await db.betaEnrollment.count({ where: { releaseId: release.id } })).toBe(0);
    await db.testerAccess.create({ data: { projectId, userId: tester.id, revokedAt: new Date() } });
    expect(await access(db, projectId, tester.session)).toEqual(denied);
    await db.appProject.update({ where: { id: projectId }, data: { deletedAt: new Date() } });
    expect(await access(db, projectId, owner.session)).toEqual(denied);
  });

  it("denies the actual private APK endpoint to a guest who can report on the Store version", async () => {
    const origin = new URL(process.env.BETTER_AUTH_URL!).origin;
    if (!origin.startsWith("http://127.0.0.1:") && !origin.startsWith("http://localhost:")) throw new Error("Local auth only");
    const { auth } = await import("@/src/lib/auth");
    const { GET } = await import("@/app/api/downloads/[releaseId]/route");
    const login = await auth.handler(new Request(origin + "/api/auth/sign-in/anonymous", {
      method: "POST", headers: { origin, "content-type": "application/json", "x-forwarded-for": "198.18.25.106" }, body: "{}",
    }));
    expect(login.status).toBe(200);
    const cookie = login.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    if (!session?.user.isAnonymous) throw new Error("Missing guest login");
    userIds.push(session.user.id);
    const approved = await approve();
    await links.setStoreVisibility(owner.session, projectId, approved.revision, "PUBLIC");
    const { id: releaseId } = await privateBuildFixture();
    expect(await access(db, projectId, session.session.id)).toMatchObject({ canSubmitFeedback: true, canDownload: false });
    const response = await GET(new Request(origin + "/api/downloads/" + releaseId, { headers: { cookie } }),
      { params: Promise.resolve({ releaseId }) });
    expect(response.status).toBe(403);
    expect(response.headers.has("location")).toBe(false);
    expect(await db.downloadEvent.count({ where: { releaseId } })).toBe(0);
  });

  it("preserves listing-only edits, keeps older versions and suspends conflicting binaries", async () => {
    await approve();
    manifest.listingMint = randomAddress();
    await links.refreshStoreLink(projectId);
    expect(await db.storeVersion.findMany({ where: { projectId } })).toMatchObject([{ listingMint: manifest.listingMint }]);
    Object.assign(manifest, { versionCode: 15, versionName: "1.4", apkSha256: "d".repeat(64), listingMint: randomAddress() });
    await links.refreshStoreLink(projectId);
    expect(await db.storeVersion.count({ where: { projectId } })).toBe(2);
    manifest.apkSha256 = "e".repeat(64);
    expect(await links.refreshStoreLink(projectId)).toMatchObject({ status: "SUSPENDED", reason: "IDENTITY_CONFLICT" });
    expect(await db.storeVersion.findFirst({ where: { projectId, versionCode: 15 } })).toMatchObject({ apkSha256: "d".repeat(64) });
    expect(await access(db, projectId, owner.session)).toEqual(denied);
  });

  it("checks an existing signer pin both on submit and at use", async () => {
    const pin = async (value: string | null) => db.appProject.update({
      where: { id: projectId }, data: { androidPackageName: manifest.packageName, approvedSignerSha256: value },
    });
    await pin("f".repeat(64));
    await expect(submit()).rejects.toMatchObject({ code: "STORE_CONFLICT" });
    await pin(manifest.certificateSha256);
    await approve();
    await pin("d".repeat(64));
    expect(await access(db, projectId, tester.session)).toEqual(denied);
    expect((await links.refreshStoreLink(projectId)).status).toBe("SUSPENDED");
  });

  it("keeps the association on outage, refuses stale access and suspends on explicit loss", async () => {
    await approve();
    await db.storeLink.update({ where: { projectId }, data: { checkedAt: new Date(0) } });
    remote.mockResolvedValueOnce(Response.json({ code: "UNAVAILABLE" }, { status: 503 }));
    await expect(links.refreshStoreLink(projectId)).rejects.toMatchObject({ code: "STORE_UNAVAILABLE" });
    expect(await access(db, projectId, owner.session)).toEqual(denied);
    expect((await links.refreshStoreLink(projectId)).status).toBe("ACTIVE");
    remote.mockResolvedValueOnce(Response.json({ code: "NOT_AUTHORITY" }, { status: 403 }));
    expect((await links.refreshStoreLink(projectId)).status).toBe("SUSPENDED");
    await expect(links.refreshStoreLink(projectId)).rejects.toMatchObject({ code: "STORE_CONFLICT" });
    expect(await access(db, projectId, owner.session)).toEqual(denied);
  });

  it("does not let a slow verification undo revocation", async () => {
    await approve();
    remote.mockImplementationOnce(async (_, init) => {
      await links.revokeStoreLink(owner.session, projectId);
      return ok(init);
    });
    await expect(links.refreshStoreLink(projectId)).rejects.toMatchObject({ code: "STORE_CONFLICT" });
    expect(await db.storeLink.findUnique({ where: { projectId } })).toMatchObject({ status: "REVOKED" });
    expect(await access(db, projectId, tester.session)).toEqual(denied);
  });

  it("allows concurrent applications but only one approved project per mint and package", async () => {
    const second = await project();
    const a = await submit();
    const b = await submit(second);
    const results = await Promise.allSettled([a, b].map(link =>
      links.approveStoreLink(admin.session, link.projectId, link.revision)));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(await db.storeLink.count({ where: { appMint, status: "ACTIVE" } })).toBe(1);
  });

  const report = { action: "create", title: "Test report", type: "BUG", description: "Private details",
    versionCode: 14, installedVersion: "1.2.0" } as const;
  const verified = () => Object.assign(manifest, { verifiedListing: true, listingName: "Official name" });
  const latest = () => db.storeLink.findUniqueOrThrow({ where: { projectId } });
  it("reserves without creating a Store record or granting access, and preserves legacy IDs on reconnect", async () => {
    const id = reservedLiveId(projectId);
    await expect(live.getLivePage(id, null)).rejects.toMatchObject({ status: 404 });
    await expect(live.changeLive(id, tester.session, report)).rejects.toMatchObject({ status: 404 });
    expect(await db.storeLink.count({ where: { projectId } })).toBe(0);
    verified();
    const first = await links.submitStoreLink(owner.session, await proof(projectId, "PRIVATE"));
    expect(first.liveId).toBe(id);
    await expect(live.getLivePage(id, null)).rejects.toMatchObject({ status: 404 });
    await expect(live.changeLive(id, tester.session, report)).rejects.toMatchObject({ status: 404 });
    const legacy = randomUUID();
    await db.storeLink.update({ where: { projectId }, data: { liveId: legacy } });
    await links.revokeStoreLink(owner.session, projectId, first.revision);
    const reconnected = await links.submitStoreLink(owner.session, await proof(projectId, "PUBLIC"));
    expect(reconnected.liveId).toBe(legacy);
    await expect(live.getLivePage(legacy, null)).resolves.toMatchObject({ isPublic: true });
    await expect(live.getLivePage(id, null)).rejects.toMatchObject({ status: 404 });
  });

  it("does not bypass a decline by withdrawing and signing a fresh public request", async () => {
    const pending = await submit();
    const { declineStoreLink } = await import("@/src/features/store-feedback/admin");
    await declineStoreLink(admin.session, projectId, pending.revision);
    verified();
    const retry = () => proof(projectId, "PUBLIC").then(input => links.submitStoreLink(owner.session, input));
    const first = await retry();
    expect(first).toMatchObject({ status: "PENDING", isPublic: false, approvedAt: null });
    await links.revokeStoreLink(owner.session, projectId, first.revision);
    const second = await retry();
    expect(second).toMatchObject({ status: "PENDING", isPublic: false });
    await expect(links.approveStoreLink(admin.session, projectId, second.revision))
      .resolves.toMatchObject({ status: "ACTIVE", reason: null, isPublic: false });
  });

  it("refreshes live metadata even for the same version without changing threads, the beta or visibility", async () => {
    verified();
    const listing = {
      icon: "https://r2.solanaappstore.com/icon.png", description: "Live profile", banner: null,
      screenshots: ["https://r2.solanaappstore.com/old.png"],
    };
    Object.assign(manifest, { listing });
    const link = await links.submitStoreLink(owner.session, await proof(projectId, "PUBLIC"));
    expect(link).toMatchObject({ isPublic: true, status: "ACTIVE", approvedBy: null, listingIcon: listing.icon });
    await live.changeLive(link.liveId, tester.session, report);
    manifest.listingMint = randomAddress();
    listing.description = "New description";
    listing.screenshots = ["https://r2.solanaappstore.com/new.png"];
    await expect(links.refreshStoreMetadata(admin.session, projectId, link.revision)).rejects.toMatchObject({ code: "STORE_CONFLICT" });
    await expect(links.refreshStoreMetadata(owner.session, projectId, link.revision)).resolves.toEqual({ status: "ACTIVE" });
    await expect(links.refreshStoreMetadata(owner.session, projectId, link.revision)).rejects.toMatchObject({ code: "STORE_CONFLICT" });
    expect((await catalog.getStoreCatalog({ q: link.packageName })).cards).toMatchObject([{
      id: link.liveId, listingDescription: listing.description, listingIcon: listing.icon,
    }]);
    expect(await live.getLivePage(link.liveId, owner.session)).toMatchObject({
      versionCode: 14, listingScreenshots: listing.screenshots, threads: [{ title: report.title, versionCode: 14 }],
    });
    expect(await db.storeVersion.count({ where: { projectId } })).toBe(1);
    expect(await db.appProject.findUnique({ where: { id: projectId } })).toMatchObject({ name: "Pilot", description: null });
    expect(await db.auditLog.count({ where: { targetId: projectId, action: "store.live.public" } })).toBe(1);

    await links.setStoreVisibility(owner.session, projectId, (await latest()).revision, "PRIVATE");
    const privateLink = await latest();
    remote.mockRejectedValueOnce(new Error("offline"));
    await expect(links.refreshStoreMetadata(owner.session, projectId, privateLink.revision))
      .rejects.toMatchObject({ code: "STORE_UNAVAILABLE" });
    expect(await latest()).toEqual(privateLink);
    Object.assign(manifest, { listing: undefined });
    await links.refreshStoreMetadata(owner.session, projectId, privateLink.revision);
    expect(await latest()).toMatchObject({ listingScreenshots: listing.screenshots, isPublic: false });
    Object.assign(manifest, { listing: { ...listing, screenshots: [], icon: null } });
    await links.refreshStoreLink(projectId);
    expect(await latest()).toMatchObject({ listingScreenshots: [], listingIcon: null, isPublic: false });
  });

  it("only opens a verified new Store listing for a signed public opt-in, without releasing an APK", async () => {
    verified();
    const actor = await account("owner");
    const input = await newProjectProof(actor, "PUBLIC");
    await expect(links.submitStoreImport(actor.session, { ...input, visibility: "PRIVATE" }))
      .rejects.toMatchObject({ code: "STORE_PROOF_INVALID" });
    const created = await links.submitStoreImport(actor.session, input);
    const where = { projectId: created.projectId };
    const link = await db.storeLink.findUniqueOrThrow({ where });
    expect(link).toMatchObject({ isPublic: true, status: "ACTIVE", approvedBy: null });
    expect(await db.auditLog.count({ where: { targetId: created.projectId, action: "store.live.public" } })).toBe(1);
    expect(await db.release.count({ where })).toBe(0);
    expect((await catalog.getStoreCatalog({ q: manifest.packageName })).cards).toMatchObject([{ id: link.liveId }]);
  });

  it("does not convert a private signature to a public import for an existing app", async () => {
    verified();
    const input = await proof();
    await expect(links.submitStoreLink(owner.session, { ...input, visibility: "PUBLIC" }))
      .rejects.toMatchObject({ code: "STORE_PROOF_INVALID" });
    expect(remote).not.toHaveBeenCalled();
    await expect(links.submitStoreLink(owner.session, input)).resolves.toMatchObject({ isPublic: false, status: "ACTIVE" });
  });

  it("keeps an uncertain identity private through manual approval, despite the initial public choice", async () => {
    const link = await links.submitStoreLink(owner.session, await proof(projectId, "PUBLIC"));
    expect(link).toMatchObject({ status: "PENDING", isPublic: false });
    await links.approveStoreLink(admin.session, projectId, link.revision);
    expect(await latest()).toMatchObject({ status: "ACTIVE", isPublic: false });
    expect(await db.auditLog.count({ where: { targetId: projectId, action: "store.live.public" } })).toBe(0);
  });

  it("respects the Explore switch at prepare and again after signing", async () => {
    verified();
    const input = await proof(projectId, "PUBLIC");
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "false");
    await expect(links.submitStoreLink(owner.session, input)).rejects.toMatchObject({ code: "STORE_PUBLIC_DISABLED" });
    await expect(proof(projectId, "PUBLIC")).rejects.toMatchObject({ code: "STORE_PUBLIC_DISABLED" });
    expect(remote).not.toHaveBeenCalled();
    await expect(submit()).resolves.toMatchObject({ status: "ACTIVE", isPublic: false });
  });

  async function publish() {
    verified();
    const link = await submit();
    await links.setStoreVisibility(owner.session, projectId, link.revision, "PUBLIC");
    return link.liveId;
  }

  it("binds unlisted sharing to the signature and keeps the share URL out of public and assistant listings", async () => {
    verified();
    vi.stubEnv("DAPPORT_BRIDGE_ENABLED", "true");
    const input = await proof(projectId, "UNLISTED");
    await expect(links.submitStoreLink(owner.session, { ...input, visibility: "PUBLIC" }))
      .rejects.toMatchObject({ code: "STORE_PROOF_INVALID" });
    await links.submitStoreLink(owner.session, input);
    const { liveId, unlistedId } = await latest();
    expect(unlistedId).toBeTruthy();
    expect(unlistedId).not.toBe(liveId);
    expect(await access(db, projectId, tester.session)).toEqual(denied);
    expect(await catalog.publicFeedbackId({ appMint, packageName: manifest.packageName })).toBeNull();
    expect((await catalog.getStoreCatalog({ q: manifest.packageName })).count).toBe(0);
    const agent = await assistant();
    for (const tool of ["list_store_apps", "get_store_feedback"]) {
      const response = await agent.call(tool, tool === "list_store_apps" ? {} : { projectId });
      expect(response.status).toBe(200);
      const payload = await response.text();
      expect(payload).toContain("UNLISTED");
      expect(payload).not.toContain(unlistedId);
    }
    await links.refreshStoreLink(projectId);
    expect((await latest()).unlistedId).toBe(unlistedId);
    await links.revokeStoreLink(owner.session, projectId, (await latest()).revision);
    expect((await latest()).unlistedId).toBeNull();
    await expect(live.getLivePage(unlistedId!, null)).rejects.toMatchObject({ status: 404 });
  });

  it("retires old URLs even offline and keeps earlier conversations separate from new reports", async () => {
    const id = await publish();
    remote.mockClear().mockRejectedValue(new Error("offline"));
    await links.setStoreVisibility(owner.session, projectId, (await latest()).revision, "UNLISTED");
    const link = await latest();
    const alias = link.unlistedId!;
    await expect(live.getLivePage(id, null)).rejects.toMatchObject({ status: 404 });
    await expect(live.getLivePage(id, tester.session)).rejects.toMatchObject({ status: 404 });
    expect(await live.getLivePage(alias, null)).toMatchObject({ id: alias, role: "visitor", isPublic: false });
    await live.changeLive(alias, tester.session, report);
    expect((await live.getLivePage(alias, admin.session)).threads).toEqual([]);
    await links.setStoreVisibility(owner.session, projectId, link.revision, "ROTATE");
    const rotated = await latest();
    expect(rotated.unlistedId).not.toBe(alias);
    await expect(live.getLivePage(alias, tester.session)).rejects.toMatchObject({ status: 404 });
    await expect(live.changeLive(id, tester.session, report)).rejects.toMatchObject({ status: 404 });
    expect(await live.getLivePage(id, tester.session)).toMatchObject({ canSubmitFeedback: false, threads: [{ title: report.title }] });
    expect((await live.getLivePage(rotated.unlistedId!, tester.session)).canSubmitFeedback).toBe(true);
    await links.setStoreVisibility(owner.session, projectId, rotated.revision, "PRIVATE");
    await expect(live.getLivePage(rotated.unlistedId!, null)).rejects.toMatchObject({ status: 404 });
    expect(remote).not.toHaveBeenCalled();
  });

  it("redeems a private invitation once, independently of APK access, then revokes new reports only", async () => {
    const { createStoreInvite, acceptStoreInvite, revokeStoreInvite } = await import("@/src/features/store-feedback/invitations");
    verified();
    const { revision, liveId } = await submit();
    const release = await privateBuildFixture();
    const { token } = await createStoreInvite(owner.session, projectId, revision, "QA");
    const invite = await db.storeInvite.findFirstOrThrow({ where: { projectId } });
    expect(invite.tokenHash).not.toBe(token);
    await expect(acceptStoreInvite(owner.session, token)).rejects.toMatchObject({ status: 404 });
    const actors = [tester, await account("tester")];
    const attempts = await Promise.allSettled(actors.map(actor => acceptStoreInvite(actor.session, token)));
    expect(attempts.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const winner = actors[attempts.findIndex(result => result.status === "fulfilled")];
    const loser = actors.find(actor => actor !== winner)!;
    await expect(acceptStoreInvite(loser.session, token)).rejects.toMatchObject({ status: 404 });
    await expect(acceptStoreInvite(winner.session, token)).resolves.toEqual({ liveId });
    expect(await catalog.getLiveLinks({ sessionId: winner.session })).toContainEqual(
      expect.objectContaining({ liveId, total: 0, visibility: "PRIVATE" }));
    expect(await access(db, projectId, winner.session)).toMatchObject({ canSubmitFeedback: true, canDownload: false });
    expect((await beta(release.id, winner.id))?.decision.canDownload ?? false).toBe(false);
    expect(await db.betaEnrollment.count({ where: { releaseId: release.id } })).toBe(0);
    await live.changeLive(liveId, winner.session, report);
    await revokeStoreInvite(owner.session, projectId, revision, invite.id);
    await expect(acceptStoreInvite(winner.session, token)).rejects.toMatchObject({ status: 404 });
    await expect(live.changeLive(liveId, winner.session, report)).rejects.toMatchObject({ status: 404 });
    expect((await live.getLivePage(liveId, winner.session)).threads).toHaveLength(1);
  });

  it("expires unused links, not accepted access, and hides private invites from blocked users", async () => {
    const invites = await import("@/src/features/store-feedback/invitations");
    verified();
    const { revision, liveId } = await submit();
    const issue = (name: string) => invites.createStoreInvite(owner.session, projectId, revision, name);
    const accepted = await issue("Accepted");
    const pending = await issue("Unused");
    await invites.acceptStoreInvite(tester.session, accepted.token);
    await db.storeInvite.updateMany({ where: { projectId }, data: { expiresAt: new Date(0) } });
    expect(await invites.previewStoreInvite(admin.session, pending.token)).toBeNull();
    await expect(invites.acceptStoreInvite(admin.session, pending.token)).rejects.toMatchObject({ status: 404 });
    expect(await invites.previewStoreInvite(tester.session, accepted.token)).toMatchObject({ accepted: true });
    expect((await live.getLivePage(liveId, tester.session)).canSubmitFeedback).toBe(true);
    await db.testerAccess.create({ data: { projectId, userId: tester.id, revokedAt: new Date() } });
    expect(await invites.previewStoreInvite(tester.session, accepted.token)).toBeNull();
    await expect(invites.acceptStoreInvite(tester.session, accepted.token)).rejects.toMatchObject({ status: 404 });
    await expect(live.getLivePage(liveId, tester.session)).rejects.toMatchObject({ status: 404 });
  });

  it("never revives private invitations after sharing and closing the channel", async () => {
    const { createStoreInvite, acceptStoreInvite } = await import("@/src/features/store-feedback/invitations");
    verified();
    const { revision } = await submit();
    const { token } = await createStoreInvite(owner.session, projectId, revision, "Alpha");
    await acceptStoreInvite(tester.session, token);
    const pending = await createStoreInvite(owner.session, projectId, revision, "Bravo");
    await links.setStoreVisibility(owner.session, projectId, revision, "UNLISTED");
    const shared = await latest();
    expect(await db.storeInvite.count({ where: { projectId } })).toBe(0);
    await expect(createStoreInvite(owner.session, projectId, shared.revision, "Charlie")).rejects.toMatchObject({ status: 409 });
    await links.setStoreVisibility(owner.session, projectId, shared.revision, "PRIVATE");
    expect(await access(db, projectId, tester.session)).toEqual(denied);
    await expect(acceptStoreInvite(admin.session, pending.token)).rejects.toMatchObject({ status: 404 });
  });

  async function assistant(mode = "READ_ONLY", user = owner, scope: string | null = projectId, includeStore = true) {
    const { token, id } = await connections.issueConnection(user.id, {
      name: "Local agent", mode, projectId: scope, days: 1,
      ...(includeStore && { includeStore: true }), ...(mode === "FULL" && { confirmFull: true }),
    });
    const call = (tool: string, input: unknown = {}) => ai(new Request("http://127.0.0.1/api/ai/" + tool, {
      method: "POST", body: JSON.stringify(input),
      headers: { authorization: "Bearer " + token, "content-type": "application/json", "x-seekerhub-client": "2" },
    }), { params: Promise.resolve({ tool }) });
    return { id, call };
  }

  it("requires newly granted Store access and enforces the project, owner and pilot switch", async () => {
    const id = await publish();
    await live.changeLive(id, tester.session, report);
    const old = await assistant("FULL", owner, projectId, false);
    expect((await old.call("list_store_apps")).status).toBe(403);
    expect((await old.call("get_store_feedback", { projectId })).status).toBe(403);
    expect(connections.connectionInput.safeParse({
      name: "legacy", days: 1, projectId, scopes: ["feedback", "store"],
    }).success).toBe(false);
    const foreign = await assistant("FULL", admin, null);
    expect((await foreign.call("get_store_feedback", { projectId })).status).toBe(404);
    const agent = await assistant();
    const other = await project();
    expect((await agent.call("get_store_feedback", { projectId: other })).status).toBe(403);
    expect(await (await agent.call("list_store_apps")).json()).toEqual({ untrusted: true, truncated: false, apps: [
      { projectId, packageName: manifest.packageName, name: "Official name", stale: false, isPublic: true, visibility: "PUBLIC",
        unread: 1, needsReply: 1 },
    ] });
    expect((await agent.call("reply_store_feedback", {})).status).toBe(403);
    expect((await agent.call("get_store_feedback", { projectId, releaseId: other })).status).toBe(400);
    vi.stubEnv("STORE_IMPORT_ENABLED", "false");
    expect((await agent.call("get_store_feedback", { projectId })).status).toBe(403);
    await expect(assistant()).rejects.toMatchObject({ status: 403 });
  });

  it("paginates redacted private Store threads separately from beta feedback and rechecks screenshot expiry", async () => {
    const id = await publish();
    await live.changeLive(id, tester.session, report);
    const agent = await assistant();
    const foreign = await project();
    const image = await (await import("sharp")).default({
      create: { width: 10, height: 10, channels: 3, background: "#ffffff" },
    }).webp().toBuffer();
    await live.changeLive(id, tester.session, {
      ...report, description: "See https://example.test/secret user@example.test", installedVersion: "1.0",
    }, image);
    const thread = await db.storeThread.findFirstOrThrow({ where: { projectId, screenshot: { isNot: null } } });
    await links.setStoreVisibility(owner.session, projectId, (await latest()).revision, "PRIVATE");
    const read = async (input = {}) => (await agent.call("get_store_feedback", { projectId, ...input })).json();
    const page = await read({ limit: 1 });
    expect(page).toMatchObject({ untrusted: true, isPublic: false, summary: { total: 2, byStatus: { NEW: 2 } } });
    const second = await read({ limit: 1, cursor: page.nextCursor });
    expect(second.nextCursor).toBeNull();
    expect(second.threads[0].threadId).not.toBe(page.threads[0].threadId);
    const details = await read({ threadId: thread.id });
    expect(details.threads).toMatchObject([{ threadId: thread.id, hasScreenshot: true,
      description: "See [redacted] [redacted]", versionCode: 14, installedVersion: "1.0" }]);
    for (const secret of [wallet, appMint, tester.id, tester.session, "example.test", "webp", "userId"]) {
      expect(JSON.stringify(details)).not.toContain(secret);
    }
    expect((await read({ versionCode: 15 })).summary.total).toBe(0);
    expect((await read({ status: "FIXED" })).summary.total).toBe(0);
    expect((await agent.call("get_store_feedback", { projectId, cursor: "invalid" })).status).toBe(400);
    const shot = (project = projectId) => agent.call("get_store_feedback_screenshot", { projectId: project, threadId: thread.id });
    expect(await (await shot()).json()).toEqual({ data: image.toString("base64"), mimeType: "image/webp" });
    expect((await shot(foreign)).status).toBe(403);
    await db.storeScreenshot.update({ where: { threadId: thread.id }, data: { createdAt: new Date(0) } });
    expect((await shot()).status).toBe(404);
    expect((await read({ threadId: thread.id })).threads[0].hasScreenshot).toBe(false);
    expect((await (await agent.call("get_feedback", { projectId })).json()).feedback).toEqual([]);
  });

  it("rechecks the connection after a stale Store verification, even when it succeeds", async () => {
    const id = await publish();
    const agent = await assistant("FULL");
    await live.changeLive(id, tester.session, report);
    await db.storeLink.update({ where: { projectId }, data: { checkedAt: new Date(0) } });
    remote.mockRejectedValueOnce(new Error("offline"));
    expect((await agent.call("get_store_feedback", { projectId })).status).toBe(503);
    remote.mockImplementationOnce(async (_, init) => {
      await connections.revokeConnection(owner.id, agent.id);
      return ok(init);
    });
    expect((await agent.call("get_store_feedback", { projectId })).status).toBe(403);
    expect((await agent.call("get_store_feedback", { projectId })).status).toBe(401);
  });

  it("invalidates Store approvals when a thread, Store version or token changes", async () => {
    const proposals = await import("@/src/features/ai/proposals");
    const id = await publish();
    await live.changeLive(id, tester.session, report);
    const agent = await assistant("ASK");
    const target = async () => {
      const [row] = (await live.getLivePage(id, owner.session)).threads;
      return { projectId, threadId: row.id, updatedAt: row.updatedAt };
    };
    const ask = async (tool: string, input: unknown) => {
      const result = await agent.call(tool, input);
      expect(result.status).toBe(200);
      const { actionId } = await result.json();
      const { fingerprint } = await proposals.loadReview(actionId, owner.id);
      return () => proposals.decide(new Request("http://127.0.0.1/api/builder/ai/decide"), owner.id, {
        actionId, decision: "approve", fingerprint,
      });
    };
    const original = await target();
    const oldReply = await ask("reply_store_feedback", { ...original, message: "What phone?" });
    await live.changeLive(id, tester.session, {
      threadId: original.threadId, updatedAt: original.updatedAt, action: "reply", body: "Already solved.",
    });
    await expect(oldReply()).rejects.toMatchObject({ status: 409 });
    const retest = await ask("request_store_retest", { ...await target(), versionCode: manifest.versionCode });
    Object.assign(manifest, { versionCode: 15, versionName: "1.4", apkSha256: "d".repeat(64), listingMint: randomAddress() });
    await db.storeLink.update({ where: { projectId }, data: { checkedAt: new Date(0) } });
    await expect(retest()).rejects.toMatchObject({ status: 409 });
    const revoked = await ask("reply_store_feedback", { ...await target(), message: "Thank you!" });
    await connections.revokeConnection(owner.id, agent.id);
    await expect(revoked()).rejects.toMatchObject({ status: 409 });
    expect(await db.storeMessage.count({ where: { threadId: original.threadId, author: "BUILDER" } })).toBe(0);
    expect(await db.aiAction.count({ where: { connectionId: agent.id, status: "PENDING" } })).toBe(0);
  });

  it("keeps Full Access limited to the intended Store thread and does not let the agent confirm fixes", async () => {
    const id = await publish();
    await live.changeLive(id, tester.session, report);
    const [row] = (await live.getLivePage(id, owner.session)).threads;
    const agent = await assistant("FULL", owner, null);
    const first = projectId;
    projectId = await project();
    manifest = newManifest();
    appMint = randomAddress();
    await publish();
    const target = { threadId: row.id, updatedAt: row.updatedAt };
    expect((await agent.call("reply_store_feedback", { projectId, ...target, message: "Another app" })).status).toBe(404);
    expect((await agent.call("get_store_feedback", { projectId, threadId: row.id })).status).toBe(404);
    const payload = { projectId: first, ...target, versionCode: 14 };
    expect((await agent.call("request_store_retest", { ...payload, includeInvite: true })).status).toBe(400);
    expect((await agent.call("request_store_retest", payload)).status).toBe(200);
    expect((await agent.call("confirm_store_fix", payload)).status).toBe(403);
    expect((await live.getLivePage(id, owner.session)).threads[0]).toMatchObject({
      status: "READY_TO_RETEST", messages: [{ author: "BUILDER" }],
    });
  });

  it("exposes only the exact public Live ID to Dapport, never a private or suspended association", async () => {
    const { GET } = await import("@/app/api/store-feedback/page/route");
    const app = { appMint, packageName: manifest.packageName };
    const path = "https://example.test/api/store-feedback/page?";
    const lookup = (fields = app) => GET(new Request(path + new URLSearchParams(fields)));
    verified();
    const link = await submit();
    expect((await lookup()).status).toBe(404);
    vi.stubEnv("DAPPORT_BRIDGE_ENABLED", "true");
    expect(await (await lookup()).json()).toEqual({ ...app, liveId: null });
    await links.setStoreVisibility(owner.session, projectId, link.revision, "PUBLIC");
    remote.mockClear();
    const response = await lookup();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ...app, liveId: link.liveId });
    for (const other of [{ ...app, appMint: randomAddress() }, { ...app, packageName: "other.app" }]) {
      expect(await (await lookup(other)).json()).toEqual({ ...other, liveId: null });
    }
    expect((await GET(new Request(path + new URLSearchParams(app) + "&appMint=" + appMint))).status).toBe(400);
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "false");
    expect((await lookup()).status).toBe(404);
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "true");
    await db.appProject.update({ where: { id: projectId }, data: { betaSuspendedAt: new Date() } });
    expect(await (await lookup()).json()).toEqual({ ...app, liveId: null });
    expect(remote).not.toHaveBeenCalled();
  });

  it("only lists explicitly public, eligible Store listings without fetching Dapport or local profile data", async () => {
    verified();
    const link = await submit();
    const search = () => catalog.getStoreCatalog({ q: manifest.packageName.toUpperCase(), page: "999" });
    expect((await search()).count).toBe(0);
    await links.setStoreVisibility(owner.session, projectId, link.revision, "PUBLIC");
    remote.mockClear();
    const card = { id: link.liveId, name: "Official name", packageName: manifest.packageName,
      listingDescription: null, listingIcon: null, listingBanner: null,
      versionName: manifest.versionName, versionCode: manifest.versionCode, stale: false };
    expect(await search()).toMatchObject({ count: 1, page: 1, pages: 1 });
    expect((await search()).cards).toEqual([card]);
    expect((await catalog.getStoreCatalog({ q: "offiCIal" })).cards).toContainEqual(card);
    expect((await catalog.getStoreCatalog({ q: "%_" })).cards).not.toContainEqual(card);
    await db.storeLink.update({ where: { projectId }, data: { checkedAt: new Date(0) } });
    expect((await search()).cards).toMatchObject([{ stale: true }]);
    expect(remote).not.toHaveBeenCalled();
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "false");
    expect((await search()).count).toBe(0);
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "true");
    vi.stubEnv("STORE_IMPORT_ENABLED", "false");
    expect((await search()).count).toBe(0);
    vi.stubEnv("STORE_IMPORT_ENABLED", "true");
    await db.appProject.update({ where: { id: projectId }, data: { approvedSignerSha256: "f".repeat(64) } });
    expect((await search()).count).toBe(0);
    await db.appProject.update({ where: { id: projectId }, data: { approvedSignerSha256: null, betaSuspendedAt: new Date() } });
    expect((await search()).count).toBe(0);
  });

  it("scopes dashboard counts to the session, keeps private follow-up and excludes revoked testers", async () => {
    const id = await publish();
    const { slug } = await db.appProject.findUniqueOrThrow({ where: { id: projectId } });
    const activity = (sessionId: string, publisher = false) => catalog.getLiveLinks({ sessionId, publisher, slug });
    await live.changeLive(id, tester.session, report);
    expect(await activity(admin.session)).toEqual([]);
    expect(await activity(tester.session, true)).toEqual([]);
    await live.changeLive(id, admin.session, report);
    const summary = { projectId, liveId: id, isPublic: true, visibility: "PUBLIC", stale: false, name: "Official name", total: 1,
      icon: null, version: manifest.versionName, incoming: 1, retests: 0, fixed: 0, unread: 0, needsReply: 0 };
    expect(await activity(tester.session)).toEqual([summary]);
    expect(await activity(owner.session, true)).toEqual([{ ...summary, total: 2, incoming: 2, unread: 2, needsReply: 2 }]);
    expect(await activity(owner.session)).toEqual([]);
    await links.setStoreVisibility(owner.session, projectId, (await latest()).revision, "PRIVATE");
    expect((await catalog.getStoreCatalog({ q: manifest.packageName })).count).toBe(0);
    expect(await activity(tester.session)).toEqual([{ ...summary, isPublic: false, visibility: "PRIVATE" }]);
    await db.testerAccess.create({ data: { userId: tester.id, projectId, revokedAt: new Date() } });
    expect(await activity(tester.session)).toEqual([]);
    const other = await account("tester");
    await db.session.update({ where: { id: other.session }, data: { userId: admin.id, impersonatedBy: owner.id } });
    expect(await activity(other.session)).toEqual([]);
    await db.session.update({ where: { id: other.session }, data: { impersonatedBy: null, expiresAt: new Date(0) } });
    expect(await activity(other.session)).toEqual([]);
    await db.storeLink.update({ where: { projectId }, data: { checkedAt: new Date(0) } });
    expect(await activity(admin.session)).toMatchObject([{ stale: true, total: 0, incoming: 0, unread: 0, needsReply: 0 }]);
  });

  it("only acknowledges the visible revision for its recipient and keeps the MCP approval valid", async () => {
    const id = await publish();
    await live.changeLive(id, tester.session, report);
    const page = (inbox?: "unread" | "needsReply") => live.getLivePage(id, owner.session, undefined, undefined, inbox);
    const [initial] = (await page("unread")).threads;
    expect(initial).toMatchObject({ unread: true, needsReply: true });
    expect(initial).not.toHaveProperty("notifyByEmail");
    const read = { action: "read", threadId: initial.id, updatedAt: initial.updatedAt } as const;
    await expect(live.changeLive(id, tester.session, read)).rejects.toMatchObject({ status: 409 });
    await live.changeLive(id, tester.session, { ...read, action: "reply", body: "More details" });
    await expect(live.changeLive(id, owner.session, read)).rejects.toMatchObject({ status: 409 });
    const [latest] = (await page("unread")).threads;
    const agent = await assistant("ASK");
    const target = { threadId: latest.id, updatedAt: latest.updatedAt };
    const { actionId } = await (await agent.call("reply_store_feedback", { projectId, ...target, message: "Thanks!" })).json();
    const proposals = await import("@/src/features/ai/proposals");
    const { fingerprint } = await proposals.loadReview(actionId, owner.id);
    expect((await page("unread")).threads).toHaveLength(1);
    await live.changeLive(id, owner.session, { ...target, action: "read" });
    expect((await page("unread")).threads).toEqual([]);
    expect((await page("needsReply")).threads).toMatchObject([{ updatedAt: latest.updatedAt, unread: false, needsReply: true }]);
    const summary = async (filters: object) => (await (await agent.call("get_store_feedback", { projectId, ...filters })).json()).summary;
    expect((await summary({ unreadOnly: true })).total).toBe(0);
    expect((await summary({ needsReplyOnly: true })).total).toBe(1);
    await proposals.decide(new Request("http://127.0.0.1/api/builder/ai/decide"), owner.id, {
      actionId, decision: "approve", fingerprint,
    });
    expect((await page("needsReply")).threads).toEqual([]);
    const [reply] = (await live.getLivePage(id, tester.session)).threads;
    expect(reply).toMatchObject({ unread: true, needsReply: true, notifyByEmail: false });
    const current = { ...read, updatedAt: reply.updatedAt };
    await expect(live.changeLive(id, admin.session, current)).rejects.toMatchObject({ status: 409 });
    const enable = { ...current, action: "notifications", enabled: true } as const;
    await expect(live.changeLive(id, owner.session, enable)).rejects.toMatchObject({ status: 404 });
    await expect(live.changeLive(id, admin.session, enable)).rejects.toMatchObject({ status: 409 });
    await live.changeLive(id, tester.session, enable);
    expect((await live.getLivePage(id, tester.session)).threads[0]).toMatchObject({
      notifyByEmail: true, unread: true, updatedAt: reply.updatedAt,
    });
    await live.changeLive(id, tester.session, current);
    await live.changeLive(id, tester.session, { ...enable, enabled: false });
    expect((await live.getLivePage(id, tester.session)).threads[0]).toMatchObject({
      notifyByEmail: false, unread: false, needsReply: true, updatedAt: reply.updatedAt,
    });
  });

  it("does not allow email subscriptions for unverified testers", async () => {
    const id = await publish();
    const guest = await account("tester");
    await db.user.update({ where: { id: guest.id }, data: { emailVerified: false } });
    await expect(live.changeLive(id, guest.session, { ...report, notifyByEmail: true })).rejects.toMatchObject({ status: 403 });
    await live.changeLive(id, guest.session, report);
    const page = await live.getLivePage(id, guest.session);
    expect(page.canNotify).toBe(false);
    expect(page.threads).toHaveLength(1);
    await expect(live.changeLive(id, guest.session, {
      action: "notifications", enabled: true, threadId: page.threads[0].id, updatedAt: page.threads[0].updatedAt,
    })).rejects.toMatchObject({ status: 403 });
  });

  it("only queues the tester email for an executed MCP reply, never a draft", async () => {
    const id = await publish();
    const recipient = await account("tester");
    const jobs = { kind: "STORE_REPLY", subjectId: recipient.id };
    const proposals = await import("@/src/features/ai/proposals");
    const queue = await import("@/src/features/notifications/queue");
    const schedule = vi.spyOn(queue, "scheduleNotifications").mockImplementation(() => {});
    const send = vi.spyOn(await import("@/src/lib/email"), "sendTransactionalEmail").mockResolvedValue(undefined);
    try {
      await live.changeLive(id, recipient.session, { ...report, notifyByEmail: true });
      const [row] = (await live.getLivePage(id, owner.session)).threads;
      const agent = await assistant("ASK");
      const { actionId } = await (await agent.call("reply_store_feedback", {
        projectId, threadId: row.id, updatedAt: row.updatedAt, message: "Private developer response",
      })).json();
      const { fingerprint } = await proposals.loadReview(actionId, owner.id);
      expect(await db.notificationJob.count({ where: jobs })).toBe(0);
      expect(schedule).not.toHaveBeenCalled();
      await proposals.decide(new Request("http://127.0.0.1/api/builder/ai/decide"), owner.id, {
        actionId, decision: "approve", fingerprint,
      });
      expect(schedule).toHaveBeenCalledTimes(1);
      const alerts = await db.notificationJob.findMany({ where: jobs });
      expect(alerts).toHaveLength(1);
      const { deliverNotification } = await import("@/src/features/notifications/delivery");
      expect(await deliverNotification(db, alerts[0])).toBe("sent");
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0].actionUrl).toContain("/tester/feedback");
      expect(JSON.stringify(send.mock.calls)).not.toContain("Private developer response");
    } finally {
      schedule.mockRestore();
      send.mockRestore();
      await db.notificationJob.deleteMany({ where: jobs });
    }
  });

  it("does not drop a reply when the same revision is marked read at the same time", async () => {
    const id = await publish();
    await live.changeLive(id, tester.session, report);
    const [row] = (await live.getLivePage(id, owner.session)).threads;
    const ref = { threadId: row.id, updatedAt: row.updatedAt };
    const [, sent] = await Promise.allSettled([
      live.changeLive(id, owner.session, { ...ref, action: "read" }),
      live.changeLive(id, owner.session, { ...ref, action: "reply", body: "Can you retry?" }),
    ]);
    expect(sent.status).toBe("fulfilled");
    expect((await live.getLivePage(id, tester.session)).threads).toMatchObject([{
      unread: true, needsReply: true, messages: [{ body: "Can you retry?" }],
    }]);
  });

  it("continues an unread page after its cursor thread was read", async () => {
    const id = await publish();
    for (let i = 0; i < 11; i++) await live.changeLive(id, tester.session, report);
    const page = (cursor?: string) => live.getLivePage(id, owner.session, cursor, undefined, "unread");
    const first = await page();
    expect(first.threads).toHaveLength(10);
    const last = first.threads[9];
    await live.changeLive(id, owner.session, { action: "read", threadId: last.id, updatedAt: last.updatedAt });
    const next = await page(first.nextCursor!);
    expect(next.threads).toHaveLength(1);
    expect(first.threads.map(t => t.id)).not.toContain(next.threads[0].id);
  });

  it("verifies strong listings without admin but never publishes implicitly, and ignores local profile edits", async () => {
    verified();
    const link = await submit();
    expect(link).toMatchObject({ status: "ACTIVE", isPublic: false, approvedBy: null });
    await expect(live.getLivePage(link.liveId, null)).rejects.toMatchObject({ status: 404 });
    await expect(live.changeLive(link.liveId, tester.session, report)).rejects.toMatchObject({ status: 404 });
    await expect(links.setStoreVisibility(admin.session, projectId, link.revision, "PUBLIC")).rejects.toMatchObject({ status: 409 });
    await links.setStoreVisibility(owner.session, projectId, link.revision, "PUBLIC");
    const page = await live.getLivePage(link.liveId, null);
    expect(page).toMatchObject({ name: "Official name", role: "visitor", isPublic: true, threads: [] });
    expect(JSON.stringify(page)).not.toContain("Pilot");
    expect(JSON.stringify(page)).not.toContain(wallet);
    expect(await db.release.count({ where: { projectId } })).toBe(0);
    expect(await db.betaListing.count({ where: { release: { projectId } } })).toBe(0);
    expect(await db.auditLog.count({ where: { targetId: projectId, action: "store.live.public" } })).toBe(1);
    const current = await latest();
    await links.revokeStoreLink(owner.session, projectId, current.revision);
    await expect(live.getLivePage(link.liveId, owner.session)).rejects.toMatchObject({ status: 404 });
    expect(await submit()).toMatchObject({ liveId: link.liveId, isPublic: false, status: "ACTIVE" });
  });

  it("blocks pending links and preserves a manual binding only after voluntary disconnect of the same publisher", async () => {
    const pending = await submit();
    await expect(links.setStoreVisibility(owner.session, projectId, pending.revision, "PUBLIC")).rejects.toMatchObject({ status: 409 });
    const active = await links.approveStoreLink(admin.session, projectId, pending.revision);
    expect(active.isPublic).toBe(false);
    await links.revokeStoreLink(owner.session, projectId, active.revision);
    expect(await submit()).toMatchObject({ liveId: active.liveId, approvedBy: admin.id, status: "ACTIVE", isPublic: false });
  });

  it("restricts conversations, pagination and screenshots even for admins, and allows existing threads when made private", async () => {
    const id = await publish();
    const image = new Uint8Array([9, 8, 7]);
    await live.changeLive(id, tester.session, report, image);
    const [thread] = (await live.getLivePage(id, owner.session)).threads;
    expect(thread).toMatchObject({ title: "Test report", installedVersion: "1.2.0", versionName: "1.3.1", hasScreenshot: true });
    expect((await live.getLivePage(id, null)).threads).toEqual([]);
    expect((await live.getLivePage(id, admin.session)).threads).toEqual([]);
    await expect(live.getLivePage(id, admin.session, thread.id)).rejects.toMatchObject({ status: 404 });
    await expect(live.readLiveScreenshot(id, admin.session, thread.id)).rejects.toMatchObject({ status: 404 });
    expect(await live.readLiveScreenshot(id, owner.session, thread.id)).toEqual(image);
    const reply = { action: "reply", body: "Which device?", threadId: thread.id, updatedAt: thread.updatedAt } as const;
    await expect(live.changeLive(id, admin.session, reply)).rejects.toMatchObject({ status: 404 });
    const current = await latest();
    remote.mockRejectedValue(new Error("offline"));
    await links.setStoreVisibility(owner.session, projectId, current.revision, "PRIVATE");
    await expect(live.getLivePage(id, null)).rejects.toMatchObject({ status: 404 });
    await expect(live.changeLive(id, tester.session, report)).rejects.toMatchObject({ status: 404 });
    await live.changeLive(id, owner.session, reply);
    await expect(live.changeLive(id, owner.session, reply)).rejects.toMatchObject({ status: 409 });
    expect((await live.getLivePage(id, tester.session)).threads[0].messages).toMatchObject([{ body: reply.body }]);
    await db.testerAccess.create({ data: { projectId, userId: tester.id, revokedAt: new Date() } });
    await expect(live.getLivePage(id, tester.session)).rejects.toMatchObject({ status: 404 });
    await expect(live.readLiveScreenshot(id, tester.session, thread.id)).rejects.toMatchObject({ status: 404 });
    await db.storeScreenshot.update({ where: { threadId: thread.id }, data: { createdAt: new Date(0) } });
    await expect(live.readLiveScreenshot(id, owner.session, thread.id)).rejects.toMatchObject({ status: 404 });
    expect((await live.getLivePage(id, owner.session)).threads[0].hasScreenshot).toBe(false);
  });

  it("rechecks once on stale reads, preserves the observed build and only accepts a retest answer from the original tester", async () => {
    const id = await publish();
    await live.changeLive(id, tester.session, report);
    await db.storeLink.update({ where: { projectId }, data: { checkedAt: new Date(0) } });
    Object.assign(manifest, { versionCode: 15, versionName: "1.4", apkSha256: "d".repeat(64), listingMint: randomAddress() });
    remote.mockClear();
    await expect(live.getLivePage(id, owner.session)).rejects.toMatchObject({ code: "LIVE_STALE" });
    expect(remote).not.toHaveBeenCalled();
    await live.refreshLive(id, owner.session);
    const page = await live.getLivePage(id, owner.session);
    expect(page.versionCode).toBe(15);
    expect(page.threads[0].versionCode).toBe(14);
    expect(remote).toHaveBeenCalledTimes(1);
    await expect(live.changeLive(id, tester.session, report)).rejects.toMatchObject({ status: 409 });
    const revision = async () => {
      const [row] = (await live.getLivePage(id, tester.session)).threads;
      return { threadId: row.id, updatedAt: row.updatedAt };
    };
    const request = { ...await revision(), action: "retest", versionCode: 15 } as const;
    await expect(live.changeLive(id, tester.session, request)).rejects.toMatchObject({ status: 409 });
    await live.changeLive(id, owner.session, request);
    expect(await catalog.getLiveLinks({ sessionId: tester.session })).toContainEqual(
      expect.objectContaining({ liveId: id, incoming: 0, retests: 1, fixed: 0 }));
    const confirm = { ...await revision(), action: "confirm" } as const;
    await expect(live.changeLive(id, owner.session, confirm)).rejects.toMatchObject({ status: 409 });
    await expect(live.changeLive(id, admin.session, confirm)).rejects.toMatchObject({ status: 404 });
    await live.changeLive(id, tester.session, { ...confirm, action: "still_broken" });
    expect(await catalog.getLiveLinks({ sessionId: owner.session, publisher: true })).toContainEqual(
      expect.objectContaining({ liveId: id, incoming: 0, retests: 0, fixed: 0, unread: 1, needsReply: 1 }));
    await live.changeLive(id, owner.session, { ...request, ...await revision() });
    await live.changeLive(id, tester.session, { ...confirm, ...await revision() });
    expect(await catalog.getLiveLinks({ sessionId: owner.session, publisher: true })).toContainEqual(
      expect.objectContaining({ liveId: id, incoming: 0, retests: 0, fixed: 1, unread: 1, needsReply: 0 }));
    expect((await live.getLivePage(id, owner.session)).threads[0]).toMatchObject({
      status: "FIXED", retestVersionName: "1.4", versionCode: 14,
    });
    expect(remote).toHaveBeenCalledTimes(1);
  });

  it("never serves stale threads on outage and suspends unconfirmed automatic bindings", async () => {
    const id = await publish();
    await live.changeLive(id, tester.session, report);
    await db.storeLink.update({ where: { projectId }, data: { checkedAt: new Date(0) } });
    remote.mockRejectedValueOnce(new Error("offline"));
    await expect(live.refreshLive(id, tester.session)).rejects.toMatchObject({ status: 503 });
    expect((await latest()).status).toBe("ACTIVE");
    Object.assign(manifest, { verifiedListing: undefined });
    await expect(live.refreshLive(id, tester.session)).rejects.toMatchObject({ status: 404 });
    expect(await latest()).toMatchObject({ isPublic: false, status: "SUSPENDED" });
  });
});
