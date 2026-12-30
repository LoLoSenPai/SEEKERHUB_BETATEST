import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { isUniqueConstraintError } from "@/src/lib/prisma-errors";
import { consumeRateLimit } from "@/src/lib/rate-limit";
import { readInvitationDraft } from "@/src/features/releases/publication-context";
import { publishReleaseInputSchema, type PublishReleaseInput } from "@/src/features/releases/publish-input";
import { publishFromDashboard } from "@/src/features/releases/publish-from-dashboard";
import { activeConnection, denied, grantFields, origin, type Grant } from "./connections";
import { executeAction, proposalSchemas } from "./execute";
import { actions, allowed, isStoreAction, type Action } from "./permissions";
import { storeProposal, storeSchemas } from "./store";
import { scheduleNotifications } from "@/src/features/notifications/queue";
import { prepareUploadReview } from "./upload-approval";

const schemas = {
  ...proposalSchemas,
  ...storeSchemas,
  publish_build: z.strictObject({ projectId: z.string().cuid(), releaseId: z.string().cuid() }),
};
const missing = () => new AppError("This item is not available.", 404, "NOT_FOUND");
const stale = () => new AppError("This request has changed or expired. Ask your assistant to prepare it again.", 409, "STALE_ACTION");
type Review = {
  fields: Record<string, string>;
  expectedUpdatedAt?: string;
  expectedTargetVersionCode?: number;
  publication?: { id: string; slug: string; input: PublishReleaseInput; projectUpdatedAt: string; mediaIds: string[] };
};

async function prepare(tool: Action, input: unknown, grant: Grant) {
  if (tool === "prepare_upload") {
    if (grant.mode !== "ASK") throw denied();
    const { data, fields } = await prepareUploadReview(input, grant);
    const review: Review = { fields };
    const fingerprint = createHash("sha256").update(JSON.stringify({ tool, data, review })).digest("hex");
    return { data, review, fingerprint };
  }
  if (!Object.hasOwn(schemas, tool) || !allowed(tool, grant.scopes, grant.projectId)) throw denied();
  if (isStoreAction(tool)) {
    const { data, fingerprint, fields } = await storeProposal(tool, input, grant);
    const review: Review = { fields };
    return { data, review, fingerprint, storeGrant: grant };
  }
  const data = schemas[tool].parse(input);
  const fields: Record<string, string> = {};
  const review: Review = { fields };
  if ("projectId" in data) {
    if (grant.projectId && grant.projectId !== data.projectId) throw denied();
    const app = await prisma.appProject.findFirst({
      where: { id: data.projectId, ownerId: grant.userId, deletedAt: null },
      select: { name: true, slug: true, updatedAt: true, androidPackageName: true, description: true },
    });
    if (!app) throw missing();
    fields.App = app.name;
    fields.Package = app.androidPackageName ?? "Not set yet";
    review.expectedUpdatedAt = app.updatedAt.toISOString();
    if ("releaseId" in data) {
      const build = await prisma.release.findFirst({
        where: { id: data.releaseId, projectId: data.projectId, deletedAt: null,
          status: tool === "publish_build" ? "DRAFT" : "PUBLISHED" },
        select: { id: true, updatedAt: true, versionName: true, versionCode: true, changelog: true, invitationDraft: true,
          accessPolicy: { include: { walletEntries: { select: { address: true } } } },
          buildAsset: { select: { originalFileName: true, sha256Checksum: true, validatedAt: true, androidDebugCertificate: true } } },
      });
      if (!build) throw missing();
      fields.Build = `${build.versionName} (#${build.versionCode})`;
      review.expectedUpdatedAt = build.updatedAt.toISOString();
      if (tool === "publish_build") {
        const policy = build.accessPolicy;
        const saved = readInvitationDraft(build.invitationDraft);
        if (!policy || !saved || !build.buildAsset?.validatedAt || saved.invitation.scope !== "release" ||
            saved.testerGroupId || policy.testerGroupId || policy.walletEntries.length || policy.allowPreviousReleases ||
            (!saved.invitation.beta && !policy.requireInviteAcceptance)) {
          throw new AppError("Review this draft in Builds. Only validated, single-release audiences can be confirmed here.", 409, "REVIEW_IN_BUILDS");
        }
        const { beta, maxUses, expiresAt } = saved.invitation;
        if (!allowed(tool, grant.scopes, grant.projectId, !!beta)) throw denied();
        const publication = publishReleaseInputSchema.parse({
          changelog: build.changelog, accessPolicy: policy, invitation: saved.invitation,
        });
        fields.APK = build.buildAsset.originalFileName;
        fields["SHA-256"] = build.buildAsset.sha256Checksum;
        fields["Release notes"] = build.changelog;
        fields.Visibility = beta?.mode === "PUBLIC" ? "Public after moderator approval · no invite needed"
          : beta ? "Unlisted · anyone with the link can apply" : "Private · create an invite for this build";
        fields.Access = policy.requireVerifiedSeeker ? "Verified Seeker Genesis Token" : policy.requireLinkedWallet ? "Linked wallet" : "No wallet needed";
        fields.Places = maxUses?.toString() ?? "Unlimited";
        fields.Deadline = expiresAt ?? "No expiry";
        if (beta) {
          fields.Publisher = beta.publisherName;
          fields.Category = beta.category;
          fields.Description = app.description ?? "No description";
          fields["Testing focus"] = beta.testingFocus;
        }
        const media = beta ? await prisma.projectMedia.findMany({
          where: { projectId: data.projectId, status: "READY", deletedAt: null },
          orderBy: [{ position: "asc" }, { id: "asc" }], select: { id: true },
        }) : [];
        review.publication = {
          id: build.id, slug: app.slug, input: publication,
          projectUpdatedAt: app.updatedAt.toISOString(), mediaIds: media.map(m => m.id),
        };
      } else if (tool === "create_invite") {
        const invite = schemas.create_invite.parse(data);
        fields.Label = invite.label;
        fields.Places = invite.maxUses?.toString() ?? "Unlimited";
        fields.Deadline = invite.expiresAt ?? "No expiry";
      } else {
        review.expectedTargetVersionCode = build.versionCode;
      }
    }
    if ("feedbackId" in data) {
      const report = await prisma.feedbackReport.findFirst({
        where: { id: data.feedbackId, release: { projectId: data.projectId, deletedAt: null } },
        select: { title: true, updatedAt: true, release: { select: { versionName: true, versionCode: true } } },
      });
      if (!report) throw missing();
      review.expectedUpdatedAt = report.updatedAt.toISOString();
      fields["Tester report"] = `${report.title} · ${report.release.versionName} (#${report.release.versionCode})`;
      fields.Message = data.message;
      if (tool === "request_retest") fields["Offer personal access"] = schemas.request_retest.parse(data).includeInvite ? "Yes, include an invitation" : "No invitation";
    }
  }
  if ("name" in data) {
    fields.Name = data.name;
    fields.Description = data.description || "No description";
    if (data.publisherName !== undefined) fields.Publisher = data.publisherName || "No publisher name";
  }
  const fingerprint = createHash("sha256").update(JSON.stringify({ tool, data, review })).digest("hex");
  return { data, review, fingerprint };
}

export async function propose(tool: Action, input: unknown, grant: Grant, request: Request) {
  await consumeRateLimit({ request, action: "ai.propose", userId: grant.userId, limit: 30, windowMs: 3600_000 });
  if (grant.mode === "READ_ONLY") throw denied();
  const direct = grant.mode === "FULL";
  let dedupeKey: string | null = null;
  if (direct) {
    if (tool === "prepare_upload" || !Object.hasOwn(schemas, tool) || !allowed(tool, grant.scopes, grant.projectId)) throw denied();
    // A caller may retry after a network interruption, even once the draft is no longer a draft.
    const command = schemas[tool].parse(input);
    dedupeKey = createHash("sha256").update(JSON.stringify([grant.id, tool, command])).digest("hex");
    const previous = await prisma.aiAction.findUnique({ where: { dedupeKey } });
    if (previous) {
      if (["QUEUED", "PROCESSING", "UNKNOWN"].includes(previous.status) || (previous.status === "COMPLETED" &&
        previous.updatedAt.getTime() > Date.now() - 60_000)) return directResult(previous, true);
      await prisma.aiAction.updateMany({ where: { id: previous.id, dedupeKey }, data: { dedupeKey: null } });
    }
  }
  const prepared = await prepare(tool, input, grant);
  const { data, fingerprint, review } = prepared;
  const expiresAt = new Date(Math.min(grant.expiresAt.getTime(), Date.now() + 30 * 60_000));
  const actionData = {
    connectionId: grant.id, tool, fingerprint, expiresAt,
    projectId: "projectId" in data ? data.projectId : null,
    projectName: review.fields.App ?? review.fields.Name,
  };
  if (direct) {
    const action = await prisma.aiAction.create({
      data: { ...actionData, dedupeKey, payload: {}, status: "QUEUED" },
    }).catch(async error => {
      if (!isUniqueConstraintError(error) || !dedupeKey) throw error;
      return null;
    });
    if (!action) {
      const previous = await prisma.aiAction.findUnique({ where: { dedupeKey: dedupeKey! } });
      if (!previous) throw stale();
      return directResult(previous, true);
    }
    const claimed = await prisma.aiAction.updateMany({
      where: { id: action.id, status: "QUEUED", connection: { userId: grant.userId, mode: "FULL", ...activeConnection() } },
      data: { status: "PROCESSING" },
    });
    if (!claimed.count) throw denied();
    const result = await runAction(request, grant.userId, action.id, { tool, ...prepared });
    return directResult({ id: action.id, status: "COMPLETED", resultPath: result.url });
  }
  const pending = await prisma.aiAction.findFirst({
    where: { connectionId: grant.id, tool, fingerprint, status: "PENDING", expiresAt: { gt: new Date() } },
  });
  const action = pending ?? await prisma.aiAction.create({
    data: { ...actionData, payload: data },
  });
  return { actionId: action.id, status: "PENDING", requiresHumanApproval: true, expiresAt: action.expiresAt, reviewUrl: origin() + "/builder/ai/" + action.id };
}

function directResult(row: { id: string; status: string; resultPath: string | null }, replayed = false) {
  return { actionId: row.id, status: row.status === "QUEUED" ? "PROCESSING" : row.status,
    requiresHumanApproval: false, replayed, ...(row.resultPath ? { url: origin() + row.resultPath } : {}) };
}

export async function getAction(input: unknown, grant: Grant) {
  const { actionId } = z.strictObject({ actionId: z.string().cuid() }).parse(input);
  const row = await prisma.aiAction.findFirst({ where: { id: actionId, connectionId: grant.id },
    select: { status: true, expiresAt: true, resultPath: true, tool: true } });
  if (!row) throw missing();
  const status = ["PENDING", "APPROVED"].includes(row.status) && row.expiresAt <= new Date() ? "EXPIRED" : row.status;
  return { actionId, tool: row.tool, status, expiresAt: row.expiresAt,
    ...(row.resultPath ? { url: origin() + row.resultPath } : {}) };
}

export async function loadReview(id: string, userId: string) {
  const row = await prisma.aiAction.findFirst({
    where: { id, status: "PENDING", expiresAt: { gt: new Date() }, connection: { userId, ...activeConnection() } },
    include: { connection: { select: { ...grantFields, name: true } } },
  });
  if (!row || !Object.hasOwn(actions, row.tool) || !["ASK", "LEGACY"].includes(row.connection.mode)) throw missing();
  const tool = row.tool as Action;
  const prepared = await prepare(tool, row.payload, row.connection);
  if (prepared.fingerprint !== row.fingerprint) throw stale();
  return { ...prepared, tool, name: row.connection.name, expiresAt: row.expiresAt };
}

export async function decide(request: Request, userId: string, body: unknown) {
  const { actionId, decision, fingerprint } = z.strictObject({
    actionId: z.string().cuid(), decision: z.enum(["approve", "reject"]), fingerprint: z.string().length(64),
  }).parse(body);
  const proposal = decision === "approve" ? await loadReview(actionId, userId).catch(error => {
    if (error instanceof AppError && error.code === "NOT_FOUND") throw stale();
    throw error;
  }) : null;
  const upload = proposal?.tool === "prepare_upload";
  // Claim exactly once, also rechecking the connection after any awaited reads.
  const claim = await prisma.aiAction.updateMany({
    where: { id: actionId, fingerprint, status: "PENDING", expiresAt: { gt: new Date() },
      connection: { userId, ...activeConnection() } },
    data: upload ? { status: "APPROVED" } : { status: proposal ? "PROCESSING" : "REJECTED", payload: {} },
  });
  if (!claim.count) throw stale();
  if (!proposal || upload) return { url: upload ? "/builder/ai?upload=approved" : "/builder/ai" };
  return runAction(request, userId, actionId, proposal);
}

async function runAction(request: Request, userId: string, actionId: string,
  proposal: Awaited<ReturnType<typeof prepare>> & { tool: Action }) {
  const { tool, data, review: { publication, expectedUpdatedAt, expectedTargetVersionCode } } = proposal;
  let result: { url: string };
  try {
    if (isStoreAction(tool)) {
      if (!proposal.storeGrant || proposal.storeGrant.userId !== userId) throw denied();
      const { url, notify } = await storeProposal(tool, data, proposal.storeGrant, proposal.fingerprint);
      if (notify) scheduleNotifications();
      result = { url };
    } else if (publication) {
      const { id, input, slug, mediaIds, projectUpdatedAt } = publication;
      await publishFromDashboard(userId, id, { ...input, confirmAudienceBroadening: true },
        { updatedAt: expectedUpdatedAt!, projectUpdatedAt, mediaIds });
      result = { url: `/builder/apps/${slug}/releases/${id}` };
    } else {
      result = await executeAction(tool, { ...data,
        ...(expectedUpdatedAt && { expectedUpdatedAt }), ...(expectedTargetVersionCode && { expectedTargetVersionCode }),
      }, userId, request);
    }
  } catch (error) {
    await prisma.aiAction.update({ where: { id: actionId }, data: { status: "FAILED" } });
    throw error;
  }
  await prisma.aiAction.update({ where: { id: actionId }, data: { status: "COMPLETED", resultPath: result.url } });
  return result;
}
