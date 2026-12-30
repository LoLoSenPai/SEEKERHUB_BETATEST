import { randomInt, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hour, queueNotification, queueStoreActivity, queueTesterActivity } from "@/src/features/notifications/enqueue";
import { sendTransactionalEmail } from "@/src/lib/email";

vi.mock("@/src/lib/email", () => ({ sendTransactionalEmail: vi.fn() }));

const send = vi.mocked(sendTransactionalEmail);
const integration = process.env.RUN_INTEGRATION_TESTS === "true" ? describe : describe.skip;
const privateText = "CONFIDENTIAL https://private.example.test/invite/secret-token";
const url = (path: string) => new URL(path, process.env.BETTER_AUTH_URL).href;
let prisma: PrismaClient;
let drainNotifications: typeof import("@/src/features/notifications/queue").drainNotifications;

// Scope both the batch and the sent-history lookup, even for subjectless inboxes.
// Only supply primary keys: PostgreSQL still enforces the real dedupe keys and claims.
function scopedClient(jobIds: string[], userIds: string[], releaseIds: string[], onRead?: () => Promise<void>) {
  const scope = (where: Prisma.NotificationJobWhereInput = {}) => ({ AND: [where, { id: { in: jobIds } }] });
  return prisma.$extends({
    query: {
      notificationJob: {
        createMany({ args, query }) {
          const rows = Array.isArray(args.data) ? args.data : [args.data];
          args.data = rows.map(row => {
            const id = randomUUID();
            jobIds.push(id);
            return { ...row, id };
          });
          return query(args);
        },
        async findMany({ args, query }) {
          args.where = scope(args.where);
          const rows = await query(args);
          await onRead?.();
          return rows;
        },
        findFirst({ args, query }) {
          args.where = scope(args.where);
          return query(args);
        },
        updateMany({ args, query }) {
          args.where = scope(args.where);
          return query(args);
        },
      },
      siteFeedback: { findFirst({ args, query }) {
        args.where = { AND: [args.where ?? {}, { userId: { in: userIds } }] };
        return query(args);
      } },
      betaReport: { findFirst({ args, query }) {
        args.where = { AND: [args.where ?? {}, { userId: { in: userIds } }] };
        return query(args);
      } },
      betaListing: {
        findFirst({ args, query }) {
          args.where = { AND: [args.where ?? {}, { releaseId: { in: releaseIds } }] };
          return query(args);
        },
        count({ args, query }) {
          args.where = { AND: [args.where ?? {}, { releaseId: { in: releaseIds } }] };
          return query(args);
        },
      },
    },
  }) as unknown as Prisma.TransactionClient;
}

integration("PostgreSQL notification outbox", () => {
  let jobIds: string[], userIds: string[], releaseIds: string[];
  let db: Prisma.TransactionClient;
  const drain = () => drainNotifications(10, db);
  // Jobs processed under the same mocked clock share their lease timestamp.
  const jobs = () => db.notificationJob.findMany({
    orderBy: [{ availableAt: "asc" }, { createdAt: "asc" }, { dedupeKey: "asc" }],
  });

  beforeAll(async () => {
    for (const key of ["DATABASE_URL", "DIRECT_DATABASE_URL"]) {
      const value = process.env[key];
      if (!value && key === "DIRECT_DATABASE_URL") continue;
      const target = new URL(value ?? "http://missing.invalid");
      if (!/^postgres(ql)?:$/.test(target.protocol) || !["127.0.0.1", "localhost", "[::1]"].includes(target.hostname)
        || !target.pathname.includes("test")) throw new Error("Use a local PostgreSQL test database only.");
    }
    ({ prisma } = await import("@/src/lib/db"));
    ({ drainNotifications } = await import("@/src/features/notifications/queue"));
  });

  beforeEach(() => {
    jobIds = [];
    userIds = [];
    releaseIds = [];
    db = scopedClient(jobIds, userIds, releaseIds);
    send.mockReset().mockResolvedValue(undefined);
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    await prisma.$transaction([
      prisma.notificationJob.deleteMany({ where: { id: { in: jobIds } } }),
      prisma.siteFeedback.deleteMany({ where: { userId: { in: userIds } } }),
      prisma.user.deleteMany({ where: { id: { in: userIds } } }),
    ]);
  });

  async function builder(feedbackEmails = true) {
    const user = await db.user.create({ data: {
      name: "Notification QA", email: randomUUID() + "@example.test", emailVerified: true,
      builderProfile: { create: { status: "ACTIVE", feedbackEmails } },
    } });
    userIds.push(user.id);
    return user;
  }

  async function store(publisher: boolean) {
    vi.stubEnv("STORE_IMPORT_ENABLED", "true");
    vi.stubEnv("SEEKERHUB_VERIFICATION_SECRET", "c".repeat(64));
    const owner = await builder(!publisher);
    const tester = await db.user.create({ data: {
      name: privateText, email: randomUUID() + "@example.test", emailVerified: true,
    } });
    userIds.push(tester.id);
    const now = new Date();
    const project = await db.appProject.create({ data: { ownerId: owner.id, slug: randomUUID(), name: privateText } });
    const link = await db.storeLink.create({ data: {
      projectId: project.id, ownerId: owner.id, appMint: randomUUID(), packageName: "test." + randomUUID(),
      wallet: randomUUID(), authority: randomUUID(), revision: randomUUID(), listingName: privateText,
      versionCode: 1, status: "ACTIVE", verifiedListing: true, checkedAt: now, approvedAt: now,
      versions: { create: {
        versionCode: 1, versionName: privateText, listingMint: randomUUID(), apkSha256: "a".repeat(64),
        certificateSha256: "b".repeat(64), firstSeenAt: now, lastSeenAt: now,
      } },
    } });
    const input = { ownerId: owner.id, testerId: tester.id, publisher, notifyByEmail: publisher, unreadAt: now };
    const thread = await db.storeThread.create({ data: {
      projectId: project.id, userId: tester.id, versionCode: 1, type: "BUG", title: privateText, description: privateText,
      lastAuthor: publisher ? "BUILDER" : "TESTER", notifyByEmail: publisher, unreadAt: now, updatedAt: now,
    } });
    return { input, owner, tester, link, thread };
  }

  it.each([true, false])("groups private Store activity without disclosing thread data (publisher=%s)", async publisher => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { input, owner, tester, link, thread } = await store(publisher);
    expect(await queueStoreActivity(db, input)).toBe(true);
    expect(await queueStoreActivity(db, input)).toBe(false);
    await drain();
    const outbox = await jobs();
    const recipient = publisher ? tester : owner;
    expect(outbox).toMatchObject([{ subjectId: recipient.id, outcome: "sent" }]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      to: recipient.email, actionUrl: url(publisher ? "/tester/feedback" : "/builder/feedback"),
      notification: { key: "seekerhub/" + outbox[0].id },
    });
    expect(JSON.stringify(outbox)).not.toContain(recipient.email);
    const payload = JSON.stringify([outbox, send.mock.calls]);
    for (const value of [thread.id, link.projectId, link.liveId, link.wallet, link.packageName, link.appMint,
      (publisher ? owner : tester).email, (publisher ? owner : tester).id, "CONFIDENTIAL", "secret-token"]) {
      expect(payload).not.toContain(value);
    }
  });

  it("releases a skipped slot, ignores older unread threads and defers the next hour from actual delivery", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const boundary = (Math.floor(Date.now() / hour) + 1) * hour;
    vi.setSystemTime(boundary - 5000);
    const { input, thread, link } = await store(true);
    const where = { id: thread.id };
    await db.storeThread.create({ data: {
      userId: thread.userId, projectId: thread.projectId, versionCode: 1, title: privateText, description: privateText,
      type: "BUG", lastAuthor: "BUILDER", notifyByEmail: true, unreadAt: new Date(boundary - 6000),
    } });
    expect(await queueStoreActivity(db, input)).toBe(true);
    await db.storeThread.update({ where, data: { unreadAt: null } });
    await drain();
    expect(await jobs()).toMatchObject([{ outcome: "skipped" }]);
    expect(send).not.toHaveBeenCalled();

    async function reply(at: number) {
      vi.setSystemTime(at);
      const unreadAt = new Date();
      await db.storeThread.update({ where, data: { unreadAt, updatedAt: unreadAt } });
      expect(await queueStoreActivity(db, { ...input, unreadAt })).toBe(true);
    }
    await reply(boundary - 3000);
    const sentAt = boundary - 1000;
    vi.setSystemTime(sentAt);
    await drain();
    expect(send).toHaveBeenCalledTimes(1);
    await reply(boundary);
    await drain();
    expect((await jobs()).find(job => !job.completedAt)).toMatchObject({
      attempts: 0, availableAt: new Date(sentAt + hour),
    });
    expect(send).toHaveBeenCalledTimes(1);
    vi.setSystemTime(sentAt + hour);
    await db.storeLink.update({ where: { projectId: link.projectId }, data: { checkedAt: new Date() } });
    await drain();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each(["read", "opted out", "wrong author", "revoked", "unverified", "anonymous", "internal",
    "disabled", "stale", "disconnected", "signer mismatch", "owner opted out", "suspended"] as const)(
    "revalidates Store activity at delivery: %s", async reason => {
      const { input, owner, tester, thread } = await store(reason !== "owner opted out" && reason !== "suspended");
      expect(await queueStoreActivity(db, input)).toBe(true);
      const where = { id: thread.id };
      const projectId = thread.projectId;
      switch (reason) {
        case "read": await db.storeThread.update({ where, data: { unreadAt: null } }); break;
        case "opted out": await db.storeThread.update({ where, data: { notifyByEmail: false } }); break;
        case "wrong author": await db.storeThread.update({ where, data: { lastAuthor: "TESTER" } }); break;
        case "revoked": await db.testerAccess.create({ data: { projectId, userId: tester.id, revokedAt: new Date() } }); break;
        case "unverified": await db.user.update({ where: { id: tester.id }, data: { emailVerified: false } }); break;
        case "anonymous": await db.user.update({ where: { id: tester.id }, data: { isAnonymous: true } }); break;
        case "internal": await db.user.update({ where: { id: tester.id }, data: { email: randomUUID() + "@seekerhub.local" } }); break;
        case "disabled": vi.stubEnv("STORE_IMPORT_ENABLED", "false"); break;
        case "stale": await db.storeLink.update({ where: { projectId }, data: { checkedAt: new Date(Date.now() - hour) } }); break;
        case "disconnected": await db.storeLink.update({ where: { projectId }, data: { status: "REVOKED" } }); break;
        case "signer mismatch": await db.appProject.update({ where: { id: projectId }, data: { approvedSignerSha256: "f".repeat(64) } }); break;
        case "owner opted out": await db.builderProfile.update({ where: { userId: owner.id }, data: { feedbackEmails: false } }); break;
        case "suspended": await db.appProject.update({ where: { id: projectId }, data: { betaSuspendedAt: new Date() } }); break;
      }
      await drain();
      expect(await jobs()).toMatchObject([{ outcome: "skipped" }]);
      expect(send).not.toHaveBeenCalled();
    });

  it.each([true, false])("shares the publisher quota without losing beta activity (Store read=%s)", async read => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { input, owner, thread } = await store(false);
    expect(await queueStoreActivity(db, input)).toBe(true);
    vi.setSystemTime(Date.now() + 1000);
    expect(await queueTesterActivity(db, owner.id, randomUUID())).toBe(true);
    await db.notificationJob.updateMany({ where: { kind: "FEEDBACK" }, data: { createdAt: new Date() } });
    if (read) await db.storeThread.update({ where: { id: thread.id }, data: { unreadAt: null } });
    send.mockImplementationOnce(async () => { await drain(); });
    await drain();
    await drain();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ to: owner.email, actionUrl: url("/builder/feedback") });
    const outbox = await jobs();
    expect(outbox).toHaveLength(2);
    expect(outbox.find(job => job.kind === "FEEDBACK")?.outcome).toBe(read ? "sent" : "grouped");
    expect(outbox.find(job => job.kind === "STORE_FEEDBACK")?.outcome).toBe(read ? "skipped" : "sent");
  });

  it("defers rather than drops beta feedback when the same account receives a tester alert", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { input, tester } = await store(true);
    await db.builderProfile.create({ data: { userId: tester.id, status: "ACTIVE", feedbackEmails: true } });
    expect(await queueStoreActivity(db, input)).toBe(true);
    vi.setSystemTime(Date.now() + 1000);
    expect(await queueTesterActivity(db, tester.id, randomUUID())).toBe(true);
    await db.notificationJob.updateMany({ where: { kind: "FEEDBACK" }, data: { createdAt: new Date() } });
    await drain();
    expect(send.mock.calls.map(([mail]) => mail.actionUrl)).toEqual([url("/tester/feedback")]);
    expect((await jobs()).find(job => job.kind === "FEEDBACK")).toMatchObject({
      completedAt: null, attempts: 0, availableAt: new Date(Date.now() + hour),
    });
    vi.setSystemTime(Date.now() + hour);
    await drain();
    expect(send.mock.calls.map(([mail]) => mail.actionUrl)).toEqual([url("/tester/feedback"), url("/builder/feedback")]);
  });

  async function beta(review: "PENDING" | "APPROVED" | "REJECTED", createdById?: string) {
    const owner = await builder(false);
    const project = await db.appProject.create({ data: { ownerId: owner.id, slug: randomUUID(), name: privateText } });
    const release = await db.release.create({ data: {
      projectId: project.id, createdById: createdById ?? owner.id, status: "PUBLISHED", versionCode: 1, versionName: "1",
      changelog: privateText, accessPolicy: { create: { requireInviteAcceptance: false, allowPreviousReleases: false } },
      buildAsset: { create: {
        storageKey: randomUUID(), bucket: "test", originalFileName: "private.apk", fileSizeBytes: 1200,
        contentType: "application/vnd.android.package-archive", validatedAt: new Date(), sha256Checksum: "f".repeat(64),
      } },
      betaListing: { create: {
        mode: "PUBLIC", category: "GAMES", review, publisherName: privateText, name: privateText,
        testingFocus: privateText, reviewNote: privateText,
      } },
    } });
    releaseIds.push(release.id);
    const listing = await db.betaListing.findUniqueOrThrow({ where: { releaseId: release.id } });
    return { owner, project, release, listing };
  }

  it("rolls back the job with its originating change and ignores self activity and disabled preferences", async () => {
    const { id } = await builder(false);
    const tester = randomUUID();
    expect(await queueTesterActivity(db, id, tester)).toBe(false);
    await expect(prisma.$transaction(async tx => {
      await tx.builderProfile.update({ where: { userId: id }, data: { feedbackEmails: true } });
      expect(await queueTesterActivity(tx, id, id)).toBe(false);
      expect(await queueTesterActivity(tx, id, tester)).toBe(true);
      expect(await tx.notificationJob.count({ where: { subjectId: id } })).toBe(1);
      throw new Error("abort activity");
    })).rejects.toThrow("abort activity");
    expect(await prisma.notificationJob.count({ where: { subjectId: id } })).toBe(0);
    expect(await queueTesterActivity(db, id, tester)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("deduplicates inserts and lets only one of two drains claim the same snapshot", async () => {
    const owner = await builder();
    const at = new Date();
    const enqueue = () => queueNotification(db, { kind: "FEEDBACK", subjectId: owner.id }, at);
    await Promise.all([enqueue(), enqueue()]);
    const pending = await jobs();
    expect(pending).toHaveLength(1);
    const gate = Promise.withResolvers<void>();
    let reads = 0;
    const racing = scopedClient(jobIds, userIds, releaseIds, async () => {
      if (++reads === 2) gate.resolve();
      await gate.promise;
    });
    const results = await Promise.allSettled([drainNotifications(1, racing), drainNotifications(1, racing)]);
    expect(results.map(result => result.status)).toEqual(["fulfilled", "fulfilled"]);
    await enqueue();
    await drain();
    expect(await jobs()).toMatchObject([{ attempts: 1, outcome: "sent", completedAt: expect.any(Date) }]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      to: owner.email, actionUrl: url("/builder/feedback"), notification: expect.objectContaining({ key: "seekerhub/" + pending[0].id }),
    }));
  });

  it("retries at five minutes with the same provider key, not before or after success", async () => {
    const owner = await builder();
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = Date.now();
    await queueTesterActivity(db, owner.id, randomUUID());
    send.mockRejectedValueOnce(new Error("provider unavailable"));
    await drain();
    const retryAt = now + 300_000;
    expect(await jobs()).toMatchObject([{ attempts: 1, availableAt: new Date(retryAt), completedAt: null, outcome: null }]);
    vi.setSystemTime(retryAt - 1);
    await drain();
    expect(send).toHaveBeenCalledTimes(1);
    vi.setSystemTime(retryAt);
    await drain();
    await drain();
    const [job] = await jobs();
    expect(job).toMatchObject({ attempts: 2, outcome: "sent", completedAt: new Date(retryAt) });
    expect(send.mock.calls.map(([mail]) => mail.notification?.key)).toEqual(Array(2).fill("seekerhub/" + job.id));
  });

  it("stops after the fifth provider failure and expires old jobs without a send", async () => {
    const owner = await builder();
    const other = await builder();
    vi.useFakeTimers({ toFake: ["Date"] });
    await queueTesterActivity(db, owner.id, randomUUID());
    await queueTesterActivity(db, other.id, randomUUID());
    await db.notificationJob.updateMany({
      where: { subjectId: other.id }, data: { createdAt: new Date(Date.now() - 20 * hour) },
    });
    send.mockRejectedValue(new Error("provider unavailable"));
    for (const delayMinutes of [0, 5, 20, 80, 240]) {
      vi.setSystemTime(Date.now() + delayMinutes * 60_000);
      await drain();
    }
    vi.setSystemTime(Date.now() + 5 * hour);
    await drain();
    expect(await jobs()).toEqual(expect.arrayContaining([
      expect.objectContaining({ subjectId: owner.id, attempts: 5, outcome: "failed", completedAt: expect.any(Date) }),
      expect.objectContaining({ subjectId: other.id, outcome: "expired", completedAt: expect.any(Date) }),
    ]));
    expect(send.mock.calls.map(([mail]) => mail.to)).toEqual(Array(5).fill(owner.email));
  });

  it.each([
    ["opted out", { builderProfile: { update: { feedbackEmails: false } } }],
    ["suspended", { builderProfile: { update: { status: "SUSPENDED" } } }],
    ["unverified", { emailVerified: false }],
    ["anonymous", { isAnonymous: true }],
    ["internal", { email: randomUUID() + "@SeekerHub.Local" }],
  ] as const)("checks the builder again at delivery: %s", async (_, data) => {
    const { id } = await builder();
    expect(await queueTesterActivity(db, id, randomUUID())).toBe(true);
    await db.user.update({ where: { id }, data });
    await drain();
    expect(await jobs()).toMatchObject([{ outcome: "skipped", completedAt: expect.any(Date) }]);
    expect(send).not.toHaveBeenCalled();
  });

  it("collapses two overdue windows even if a second drain runs during the first send", async () => {
    const { id } = await builder();
    const activity = { kind: "FEEDBACK", subjectId: id } as const;
    const now = Date.now();
    await queueNotification(db, activity, new Date(now - hour));
    await queueNotification(db, activity, new Date(now));
    await db.notificationJob.updateMany({
      where: { subjectId: id, availableAt: new Date(now - hour) }, data: { createdAt: new Date(now - hour) },
    });
    expect(await jobs()).toHaveLength(2);
    // Keep the first claim open while the second worker scans for other due jobs.
    send.mockImplementationOnce(async () => { await drain(); });
    await drain();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("groups a backlog but defers new activity across the hour boundary without spending a retry", async () => {
    const { id } = await builder();
    const activity = { kind: "FEEDBACK", subjectId: id } as const;
    vi.useFakeTimers({ toFake: ["Date"] });
    const boundary = (Math.floor(Date.now() / hour) + 1) * hour;
    const sentAt = boundary - 1;
    vi.setSystemTime(sentAt);
    await queueNotification(db, activity, new Date(sentAt - hour));
    await queueNotification(db, activity);
    // PostgreSQL defaults are independent of the mocked JS clock.
    for (const availableAt of [new Date(sentAt - hour), new Date(sentAt)]) {
      await db.notificationJob.updateMany({
        where: { subjectId: id, availableAt }, data: { createdAt: availableAt },
      });
    }
    await drain();
    expect(await jobs()).toMatchObject([{ outcome: "sent" }, { outcome: "grouped" }]);
    vi.setSystemTime(boundary);
    await queueNotification(db, activity);
    await db.notificationJob.updateMany({
      where: { subjectId: id, completedAt: null }, data: { createdAt: new Date(boundary) },
    });
    await drain();
    expect((await jobs())[2]).toMatchObject({ attempts: 0, completedAt: null, availableAt: new Date(sentAt + hour) });
    expect(send).toHaveBeenCalledTimes(1);
    vi.setSystemTime(sentAt + hour);
    await drain();
    expect((await jobs())[2]).toMatchObject({ outcome: "sent", attempts: 1 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("keeps moderator links private and suppresses unsafe labels and disabled reviews", async () => {
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "true");
    const { owner, listing } = await beta("PENDING");
    const item = await db.siteFeedback.create({ data: { userId: owner.id, category: "other", message: privateText } });
    await db.betaReport.create({ data: { userId: owner.id, listingId: listing.id, reason: "other", details: privateText } });
    // Global dedupe buckets must not consume a current moderator slot from another suite.
    const at = new Date(randomInt(1, 200_000) * hour);
    await queueNotification(db, { kind: "SITE_FEEDBACK", subjectId: item.id }, at);
    await queueNotification(db, { kind: "SITE_FEEDBACK", subjectId: randomUUID() }, at);
    await queueNotification(db, { kind: "BETA_REPORT", subjectId: listing.id }, at);
    await queueNotification(db, { kind: "BETA_REVIEW", subjectId: listing.id }, at);
    await drain();
    const outbox = await jobs();
    expect(outbox).toHaveLength(3);
    for (const job of outbox) expect(job).toMatchObject({ subjectId: null, outcome: "sent" });
    expect(send.mock.calls.map(([mail]) => mail.actionUrl).sort()).toEqual([
      url("/admin/site-feedback"), url("/admin/betas?view=reports"), url("/admin/betas?view=pending"),
    ].sort());
    for (const [mail] of send.mock.calls) expect(mail.to).toBe(process.env.MODERATION_EMAIL);
    const payload = JSON.stringify([outbox, send.mock.calls]);
    for (const value of [item.id, listing.id, owner.email, "CONFIDENTIAL", "private.example.test", "secret-token"]) {
      expect(payload).not.toContain(value);
    }

    await queueNotification(db, { kind: "BETA_REVIEW", subjectId: listing.id }, new Date(at.getTime() + hour));
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "false");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + hour);
    await drain();
    expect((await jobs())[3].outcome).toBe("skipped");
    expect(send).toHaveBeenCalledTimes(3);
  });

  it.each([1, 2])("describes the actual moderation queue for %i pending builds", async count => {
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "true");
    const { listing } = await beta("PENDING");
    await db.betaListing.update({ where: { id: listing.id }, data: { name: "Orchard", publisherName: "studio.skr" } });
    if (count > 1) await beta("PENDING");
    await queueNotification(db, { kind: "BETA_REVIEW", subjectId: listing.id }, new Date(randomInt(1, 200_000) * hour));
    await drain();
    expect(send).toHaveBeenCalledTimes(1);
    const mail = send.mock.calls[0][0];
    expect(mail.subject).toBe(count === 1 ? "Orchard v1 is ready for review" : "2 public betas need review");
    expect(mail.app).toEqual(count === 1 ? { label: "Orchard v1", details: "Games · studio.skr" } : undefined);
    expect(mail.actionUrl).toBe(url("/admin/betas?view=pending"));
  });

  it.each(["APPROVED", "REJECTED"] as const)("sends %s once to the owner only while the review is current", async kind => {
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "true");
    const uploader = await builder();
    const { owner, release, project, listing } = await beta(kind, uploader.id);
    await db.betaListing.update({ where: { id: listing.id }, data: { name: "Orchard", publisherName: "studio.skr" } });
    const stale = await beta(kind, uploader.id);
    const decision = { kind, subjectId: release.id, eventId: randomUUID() };
    await queueNotification(db, decision);
    await queueNotification(db, decision);
    await queueNotification(db, { kind, subjectId: stale.release.id, eventId: randomUUID() });
    await db.betaListing.update({ where: { id: stale.listing.id }, data: { review: "PENDING" } });
    await drain();
    const outbox = await jobs();
    expect(outbox).toHaveLength(2);
    expect(outbox.find(job => job.subjectId === stale.release.id)?.outcome).toBe("skipped");
    expect(outbox.find(job => job.subjectId === release.id)?.outcome).toBe("sent");
    expect(send).toHaveBeenCalledTimes(1);
    const manage = url("/builder/apps/" + project.slug + "/releases/" + release.id);
    const mail = send.mock.calls[0][0];
    expect(mail).toMatchObject({
      to: owner.email, actionUrl: kind === "APPROVED" ? url("/beta/" + listing.id) : manage,
      subject: kind === "APPROVED" ? "Orchard v1 has been approved!" : "Orchard v1: submission rejected",
    });
    expect(mail.secondary?.url).toBe(kind === "APPROVED" ? manage : undefined);
    expect(JSON.stringify(send.mock.calls)).not.toMatch(/CONFIDENTIAL|private\.example\.test|secret-token/);
  });

  it("uses the submitted update in review mail and skips superseded decisions", async () => {
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "true");
    const { owner, listing, release } = await beta("APPROVED");
    await db.betaListingRevision.create({ data: {
      listingId: listing.id, name: "Orchard", category: "GAMES", publisherName: "Studio",
      testingFocus: "Check the island", mediaIds: [],
    } });
    await queueNotification(db, { kind: "BETA_REVIEW", subjectId: listing.id }, new Date(randomInt(1, 200_000) * hour));
    await drain();
    expect(send.mock.calls[0][0]).toMatchObject({ subject: "Orchard v1 is ready for review", to: process.env.MODERATION_EMAIL });
    await db.betaListingRevision.update({ where: { listingId: listing.id }, data: { status: "CHANGES_REQUESTED" } });
    for (const kind of ["APPROVED", "REVISION_REJECTED", "REVISION_CHANGES"] as const) {
      await queueNotification(db, { kind, subjectId: release.id, eventId: randomUUID() });
    }
    await drain();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0]).toMatchObject({
      subject: "Orchard v1 needs changes", to: owner.email, text: expect.stringContaining("approved listing has not changed"),
    });
  });

  it("keeps the build link but omits public URLs when Explore is disabled", async () => {
    vi.stubEnv("PUBLIC_BETAS_ENABLED", "false");
    const { release, project } = await beta("APPROVED");
    await queueNotification(db, { kind: "APPROVED", subjectId: release.id, eventId: randomUUID() });
    await drain();
    const mail = send.mock.calls[0][0];
    expect(mail.actionUrl).toBe(url("/builder/apps/" + project.slug + "/releases/" + release.id));
    expect(mail.secondary).toBeUndefined();
    expect(JSON.stringify(mail)).not.toContain("CONFIDENTIAL");
  });

  it("does not deliver service decisions to internal or newly unverified addresses", async () => {
    const internal = await beta("APPROVED");
    const unverified = await beta("APPROVED");
    for (const { release, project } of [internal, unverified]) {
      await queueNotification(db, { kind: "APPROVED", subjectId: release.id, eventId: randomUUID() });
      await queueNotification(db, { kind: "RESTORED", subjectId: project.id, eventId: randomUUID() });
    }
    await db.user.update({ where: { id: internal.owner.id }, data: { email: randomUUID() + "@seekerhub.local" } });
    await db.user.update({ where: { id: unverified.owner.id }, data: { emailVerified: false } });
    await drain();
    expect((await jobs()).map(job => job.outcome)).toEqual(Array(4).fill("skipped"));
    expect(send).not.toHaveBeenCalled();
  });

  it("skips an obsolete suspension and sends the current restoration to the project owner", async () => {
    const { owner, project } = await beta("PENDING");
    const event = { subjectId: project.id, eventId: randomUUID() };
    await db.appProject.update({ where: { id: project.id }, data: { betaSuspendedAt: new Date() } });
    await queueNotification(db, { kind: "SUSPENDED", ...event });
    await db.appProject.update({ where: { id: project.id }, data: { betaSuspendedAt: null } });
    await queueNotification(db, { kind: "RESTORED", ...event });
    await drain();
    expect(await jobs()).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "SUSPENDED", outcome: "skipped" }),
      expect.objectContaining({ kind: "RESTORED", outcome: "sent" }),
    ]));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      to: owner.email, actionUrl: url("/builder/apps/" + project.slug), subject: expect.stringMatching(/restored/i),
    }));
  });
});
