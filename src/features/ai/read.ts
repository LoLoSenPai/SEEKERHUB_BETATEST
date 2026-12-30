import "server-only";
import sharp from "sharp";
import { z } from "zod";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";

type Grant = { userId: string; projectId: string | null };

const listLimit = 100;
const historyLimit = 10;
const maxScreenshotBytes = 160 * 1024; // normalizeProjectMedia(..., "FEEDBACK")
const id = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const projectInput = z.strictObject({ projectId: id });
const releaseInput = projectInput.extend({ releaseId: id.optional() });
const feedbackInput = releaseInput.extend({
  cursor: z.string().max(160).optional(),
  limit: z.number().int().min(1).max(25).default(10),
  since: z.iso.datetime({ offset: true }).max(40).optional(),
});
const request = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("list_apps"), input: z.strictObject({}) }),
  z.object({ tool: z.literal("list_builds"), input: projectInput }),
  z.object({ tool: z.literal("get_analytics"), input: releaseInput }),
  z.object({ tool: z.literal("get_feedback"), input: feedbackInput }),
  z.object({ tool: z.literal("get_feedback_screenshot"), input: projectInput.extend({ feedbackId: id }) }),
]);

function missing() {
  return new AppError("Resource unavailable.", 404, "NOT_FOUND");
}

function invalid() {
  return new AppError("Invalid read request.", 400, "VALIDATION_ERROR");
}

// Free text is untrusted even after removing recognizable links, addresses and credentials.
export function content(value: string) {
  return value
    .replace(/https?:\/\/\S+|\/invite\/\S+|\S{1,128}@\S+/gi, "[redacted]")
    .replace(/\b(?:bearer\s+|(?:token|secret|password|api[_-]?key)\s*[:=]\s*)\S+/gi, "[redacted]")
    .replace(/[A-Za-z0-9_-]{32,}/g, "[redacted]");
}

function projectScope(grant: Grant, projectId = grant.projectId) {
  if (grant.projectId !== null && grant.projectId !== projectId) throw missing();
  return {
    ...(projectId !== null && { id: projectId }),
    ownerId: grant.userId, deletedAt: null,
    owner: { emailVerified: true, isAnonymous: false, builderProfile: { status: "ACTIVE" as const } },
  };
}

function releaseScope(grant: Grant, { projectId, releaseId }: z.infer<typeof releaseInput>) {
  return {
    projectId, project: projectScope(grant, projectId), deletedAt: null,
    ...(releaseId && { id: releaseId }),
  };
}

type Scope = ReturnType<typeof releaseScope>;

async function checkScope(release: Scope) {
  const project = await prisma.appProject.findFirst({
    where: release.project,
    select: { _count: { select: { releases: { where: { id: release.id, deletedAt: null } } } } },
  });
  if (!project || (release.id && !project._count.releases)) throw missing();
  return project._count.releases;
}

async function listApps(grant: Grant) {
  const rows = await prisma.appProject.findMany({
    where: projectScope(grant),
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: listLimit + 1,
    select: {
      id: true, name: true, androidPackageName: true, updatedAt: true,
      media: {
        where: { status: "READY", deletedAt: null },
        orderBy: [{ kind: "asc" }, { position: "asc" }], take: 7,
        select: { id: true, kind: true, position: true, width: true, height: true },
      },
    },
  });
  return {
    untrusted: true, truncated: rows.length > listLimit,
    apps: rows.slice(0, listLimit).map(app => ({
      id: app.id, name: content(app.name), androidPackageName: app.androidPackageName,
      updatedAt: app.updatedAt.toISOString(),
      images: app.media.map(({ id, kind, position, width, height }) => ({ id, kind, position, width, height })),
    })),
  };
}

async function listBuilds(release: Scope) {
  await checkScope(release);
  const rows = await prisma.release.findMany({
    where: release, orderBy: [{ publishedAt: "desc" }, { id: "desc" }], take: listLimit + 1,
    select: {
      id: true, versionName: true, versionCode: true, status: true, publishedAt: true, updatedAt: true,
      minSdk: true, targetSdk: true, buildAsset: { select: { fileSizeBytes: true } },
      betaListing: { select: { mode: true, review: true, withdrawnAt: true } },
    },
  });
  return {
    untrusted: true, projectId: release.projectId, truncated: rows.length > listLimit,
    builds: rows.slice(0, listLimit).map(build => ({
      id: build.id, versionName: content(build.versionName), versionCode: build.versionCode,
      status: build.status, publishedAt: build.status === "DRAFT" ? null : build.publishedAt.toISOString(),
      updatedAt: build.updatedAt.toISOString(),
      listing: build.betaListing && !build.betaListing.withdrawnAt
        ? { mode: build.betaListing.mode, review: build.betaListing.review } : null,
      minSdk: build.minSdk, targetSdk: build.targetSdk, fileSizeBytes: build.buildAsset?.fileSizeBytes.toString() ?? null,
    })),
  };
}

async function analytics(release: Scope) {
  const builds = await checkScope(release);
  const [views, uniqueViewers, downloads, uniqueDownloaders, enrollments, statuses] = await Promise.all([
    prisma.releaseViewEvent.count({ where: { release } }),
    prisma.user.count({ where: { releaseViewEvents: { some: { release } } } }),
    prisma.downloadEvent.count({ where: { release } }),
    prisma.user.count({ where: { downloadEvents: { some: { release } } } }),
    prisma.betaEnrollment.count({ where: { release } }),
    prisma.feedbackReport.groupBy({ by: ["status"], where: { release }, _count: { _all: true } }),
  ]);
  return {
    projectId: release.projectId, releaseId: release.id ?? null, builds,
    views, uniqueViewers, downloads, uniqueDownloaders, enrollments,
    feedback: statuses.reduce((total, row) => total + row._count._all, 0),
    feedbackByStatus: Object.fromEntries(statuses.map(row => [row.status, row._count._all])),
  };
}

function screenshotCutoff() {
  return new Date(Date.now() - 30 * 86400_000);
}

async function screenshot(release: Scope, feedbackId: string) {
  const image = await prisma.feedbackScreenshot.findFirst({
    where: { reportId: feedbackId, report: { release }, createdAt: { gt: screenshotCutoff() } },
    select: { webp: true },
  });
  return checkedScreenshot(image);
}

export async function checkedScreenshot(image: { webp: Uint8Array } | null) {
  if (!image || image.webp.length < 12 || image.webp.length > maxScreenshotBytes) throw missing();
  const bytes = Buffer.from(image.webp);
  if (bytes.toString("latin1", 0, 4) !== "RIFF" || bytes.toString("latin1", 8, 12) !== "WEBP" ||
      bytes.readUInt32LE(4) !== bytes.length - 8) throw missing();
  const metadata = await sharp(bytes, { limitInputPixels: 1280 * 1280 }).metadata().catch(() => null);
  if (metadata?.format !== "webp" || metadata.width > 1280 || metadata.height > 1280 ||
      (metadata.pages ?? 1) !== 1 || metadata.loop !== undefined) throw missing();
  return { data: bytes.toString("base64"), mimeType: "image/webp" };
}

// The cursor is a position, not a row lookup. Neither part can change the authorization filter.
function afterCursor(value: string) {
  const position = z.tuple([z.iso.datetime({ precision: 3 }), id]).safeParse(value.split("|"));
  if (!position.success) throw invalid();
  const [time, lastId] = position.data;
  const updatedAt = new Date(time);
  return { OR: [{ updatedAt: { lt: updatedAt } }, { updatedAt, id: { lt: lastId } }] };
}

async function feedback(grant: Grant, input: z.infer<typeof feedbackInput>) {
  const release = releaseScope(grant, input);
  const position = input.cursor === undefined ? {} : afterCursor(input.cursor);
  await checkScope(release);
  const cutoff = screenshotCutoff();
  const rows = await prisma.feedbackReport.findMany({
    where: { release, ...position, ...(input.since && { updatedAt: { gte: new Date(input.since) } }) },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: input.limit + 1,
    select: {
      id: true, releaseId: true, title: true, description: true, type: true, severity: true, sentiment: true,
      status: true, createdAt: true, updatedAt: true, builderReply: true, repliedAt: true,
      screenshot: { select: { createdAt: true } },
      messages: {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: historyLimit + 1,
        select: { id: true, author: true, body: true, createdAt: true },
      },
      targetRelease: { select: { id: true, projectId: true, deletedAt: true, versionName: true, versionCode: true } },
      retestInviteOffered: true,
      retests: {
        where: { release: releaseScope(grant, { projectId: input.projectId }) },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: historyLimit + 1,
        select: { id: true, releaseId: true, fixed: true, createdAt: true },
      },
    },
  });
  const items = rows.slice(0, input.limit).map(report => {
    const target = report.targetRelease;
    const available = target?.projectId === input.projectId && target.deletedAt === null;
    const messages = report.messages.slice(0, historyLimit).reverse().map(message => ({
      id: message.id, author: message.author, body: content(message.body), createdAt: message.createdAt.toISOString(),
    }));
    return {
      id: report.id, releaseId: report.releaseId, status: report.status, type: report.type,
      severity: report.severity, sentiment: report.sentiment,
      title: content(report.title), description: content(report.description),
      createdAt: report.createdAt.toISOString(), updatedAt: report.updatedAt.toISOString(),
      hasScreenshot: !!report.screenshot && report.screenshot.createdAt > cutoff,
      messages: !messages.length && report.builderReply
        ? [{ id: "legacy", author: "BUILDER", body: content(report.builderReply), createdAt: report.repliedAt?.toISOString() ?? null }]
        : messages,
      messagesTruncated: report.messages.length > historyLimit,
      targetReleaseId: available ? target.id : null,
      targetVersion: available ? content(target.versionName) : null,
      targetVersionCode: available ? target.versionCode : null,
      retestInviteOffered: available && report.retestInviteOffered,
      retests: report.retests.slice(0, historyLimit).map(test => ({
        id: test.id, releaseId: test.releaseId, fixed: test.fixed, createdAt: test.createdAt.toISOString(),
      })),
      retestsTruncated: report.retests.length > historyLimit,
    };
  });
  const last = items.at(-1);
  return {
    untrusted: true, feedback: items,
    nextCursor: last && rows.length > input.limit ? `${last.updatedAt}|${last.id}` : null,
  };
}

export async function readTool(tool: string, input: unknown, grant: Grant): Promise<unknown> {
  const parsed = request.safeParse({ tool, input });
  if (!parsed.success) throw invalid();
  if (!grant.userId || (grant.projectId !== null && !grant.projectId)) throw missing();
  const call = parsed.data;
  switch (call.tool) {
    case "list_apps": return listApps(grant);
    case "list_builds": return listBuilds(releaseScope(grant, call.input));
    case "get_analytics": return analytics(releaseScope(grant, call.input));
    case "get_feedback": return feedback(grant, call.input);
    case "get_feedback_screenshot": return screenshot(releaseScope(grant, call.input), call.input.feedbackId);
  }
}
