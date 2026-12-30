import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { expect, test } from "@playwright/test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import sharp from "sharp";
import { confirmAction, connectionToken, createBuilder, createMcp, localBrowser, localEnvironment } from "../fixtures/ai-mcp";
import { apkFixture } from "../fixtures/apk";
import { hasAndroidSigner, withAndroidSigner } from "../fixtures/android-signer";

test.use({ trace: "off", screenshot: "off", video: "off", serviceWorkers: "block" });

type Mcp = ReturnType<typeof createMcp>;
type Result = Record<string, unknown>;
const sha256 = (file: Buffer) => createHash("sha256").update(file).digest("hex");

function resultId(result: Result, key: "actionId" | "releaseId" | "mediaId") {
  const value = result[key];
  if (typeof value !== "string" || !/^[a-z0-9-]{1,128}$/i.test(value)) throw new Error(`Invalid MCP ${key}`);
  return value;
}

async function checkAction(mcp: Mcp, actionId: string, tool: string, status: string) {
  const action = await mcp.call("get_action", { actionId });
  expect({ actionId: action.actionId, tool: action.tool, status: action.status }).toEqual({ actionId, tool, status });
}

test("AI modes: direct private release, read-only access and single-use upload approvals", async ({
  baseURL, page,
}, testInfo) => {
  test.setTimeout(180_000);
  const { databaseUrl, origin, storageOrigin, bucket } = localEnvironment(baseURL);
  const { S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_REGION } = process.env;
  if (!S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY || !S3_REGION) throw new Error("Missing local MinIO options");
  await localBrowser(page.context(), origin);
  const run = randomUUID();
  const uploadDir = testInfo.outputPath("uploads");
  const apk = apkFixture();
  const icon = await sharp({ create: { width: 512, height: 512, channels: 3, background: "#247680" } })
    .png().toBuffer();
  await mkdir(uploadDir, { recursive: true });
  const image = { kind: "ICON" };
  const build = { changelog: "Test offline route export.", visibility: "PRIVATE", maxUses: 2 };

  const storage = new S3Client({
    endpoint: storageOrigin, forcePathStyle: true, region: S3_REGION,
    credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
  });
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  const clients: Mcp[] = [];
  try {
    const builder = await createBuilder(prisma, `Review ${run}`);
    await builder.signIn(page);

    async function connect(mode: "FULL" | "ASK" | "READ_ONLY", projectId: string | null) {
      const name = `${mode} ${run}`;
      const token = await connectionToken(page, origin, {
        name, projectId, days: 7, ...(mode === "FULL" ? { mode, confirmFull: true } : { mode }),
      });
      const mcp = createMcp(origin, uploadDir);
      clients.push(mcp);
      await mcp.connect(token);
      const grant = await prisma.aiConnection.findFirstOrThrow({
        where: { userId: builder.id, name }, select: { id: true, expiresAt: true },
      });
      const info = await mcp.call("get_connection", {});
      expect(info.mode).toBe(mode);
      expect(info.projectId).toBe(projectId);
      expect(info.expiresAt).toBe(grant.expiresAt.toISOString());
      const scopes = ["feedback", "screenshots"];
      if (mode !== "READ_ONLY") scopes.push("builds", "images", "profile", "private", "open", "invites", "replies");
      expect(Array.isArray(info.scopes) && [...info.scopes].sort()).toEqual(scopes.sort());
      return { mcp, id: grant.id };
    }

    async function checkIcon(projectId: string, result: Result) {
      const id = resultId(result, "mediaId");
      expect(await prisma.projectMedia.findMany({
        where: { projectId }, select: { id: true, kind: true, status: true, width: true, height: true },
      })).toEqual([{ id, kind: "ICON", status: "READY", width: 512, height: 512 }]);
    }

    async function checkDraft(projectId: string, result: Result) {
      const releaseId = resultId(result, "releaseId");
      expect(await prisma.release.findMany({
        where: { projectId },
        select: { id: true, status: true, versionCode: true, changelog: true,
          buildAsset: { select: { sha256Checksum: true, validatedAt: true } } },
      })).toEqual([{ id: releaseId, status: "DRAFT", versionCode: 42, changelog: build.changelog,
        buildAsset: { sha256Checksum: sha256(apk), validatedAt: expect.any(Date) } }]);
      return { projectId, releaseId };
    }

    const { mcp: full, id: fullId } = await connect("FULL", null);
    const { published, iconPath, apkPath } = await test.step("FULL creates an app, uploads, publishes privately and invites without review", async () => {
      async function direct(tool: string, args: Result) {
        const result = await full.call(tool, args);
        const actionId = resultId(result, "actionId");
        expect(result.requiresHumanApproval).toBe(false);
        expect(result.status).toBe("COMPLETED");
        await checkAction(full, actionId, tool, "COMPLETED");
        if (typeof result.url !== "string" || !URL.canParse(result.url, origin)) throw new Error("Missing action URL");
        const url = new URL(result.url, origin);
        if (url.origin !== origin || url.username || url.password) throw new Error("Unexpected action origin");
        return url.pathname;
      }

      const name = `Direct ${run}`;
      const appPath = await direct("create_app", { name, publisherName: "Aster Labs" });
      const { id: projectId, slug } = await prisma.appProject.findFirstOrThrow({
        where: { ownerId: builder.id, name }, select: { id: true, slug: true },
      });
      expect(appPath).toBe(`/builder/apps/${slug}`);
      expect(await direct("update_listing", { projectId, name, description: "Test new routes" })).toBe(appPath + "/profile");
      const iconPath = await full.stage(projectId, "ICON", "icon.png", icon);
      await checkIcon(projectId, await full.call("upload_image", { projectId, ...image, filePath: iconPath }));
      const apkPath = await full.stage(projectId, "APK", "modes.apk", apk);
      const release = await checkDraft(projectId, await full.call("upload_build", { projectId, ...build, filePath: apkPath }));
      expect(await direct("publish_build", release)).toBe(`${appPath}/releases/${release.releaseId}`);
      expect(await direct("publish_build", release)).toBe(`${appPath}/releases/${release.releaseId}`);
      expect(await prisma.release.findUniqueOrThrow({
        where: { id: release.releaseId, projectId },
        select: { status: true, betaListing: { select: { id: true } },
          accessPolicy: { select: { requireInviteAcceptance: true } }, inviteLinks: { select: { maxUses: true } } },
      })).toEqual({ status: "PUBLISHED", betaListing: null,
        accessPolicy: { requireInviteAcceptance: true }, inviteLinks: [{ maxUses: 2 }] });
      const invite = { ...release, label: `Team ${run}`, maxUses: 3 };
      expect(await direct("create_invite", invite)).toBe(`${appPath}/invites`);
      expect(await direct("create_invite", invite)).toBe(`${appPath}/invites`);
      expect(await prisma.inviteLink.count({ where: { ...invite, revokedAt: null } })).toBe(1);
      return { published: release, iconPath, apkPath };
    });

    await test.step("READ_ONLY reads the published build but cannot upload or invite", async () => {
      const { mcp, id } = await connect("READ_ONLY", published.projectId);
      const { builds } = await mcp.call("list_builds", { projectId: published.projectId });
      expect(builds).toMatchObject([{ id: published.releaseId, status: "PUBLISHED" }]);
      await mcp.expectDenied("reserve_upload", { projectId: published.projectId, ...image, fileName: "icon.png" }, "READ_ONLY");
      await mcp.expectDenied("upload_image", { projectId: published.projectId, ...image, filePath: iconPath }, "READ_ONLY", "ACCESS_DENIED");
      await mcp.expectDenied("upload_build", { projectId: published.projectId, ...build, filePath: apkPath }, "READ_ONLY", "ACCESS_DENIED");
      await mcp.expectDenied("create_invite", { ...published, label: "Not allowed" }, "READ_ONLY", "ACCESS_DENIED");
      // Successful reads are recorded in the same activity table as writes.
      expect(await prisma.aiAction.count({ where: { connectionId: id, tool: { not: "list_builds" } } })).toBe(0);
      expect(await prisma.projectMedia.count({ where: { projectId: published.projectId } })).toBe(1);
      expect(await prisma.releaseUploadSession.count({ where: { projectId: published.projectId } })).toBe(1);
      expect(await prisma.inviteLink.count({ where: published })).toBe(2);
    });

    await test.step("FULL isolates concurrent screenshots with the same basename", async () => {
      const { projectId } = published;
      const kind = "SCREENSHOT";
      const dimensions = [{ width: 360, height: 640 }, { width: 640, height: 360 }];
      const paths = await Promise.all(dimensions.map(async size => {
        const bytes = await sharp({ create: { ...size, channels: 3, background: "#247680" } }).png().toBuffer();
        return full.stage(projectId, kind, "screen.png", bytes);
      }));
      expect(path.dirname(paths[0])).not.toBe(path.dirname(paths[1]));
      const results = await Promise.all(paths.map(filePath => full.call("upload_image", { projectId, kind, filePath })));
      const ids = results.map(result => resultId(result, "mediaId"));
      expect(ids[0]).not.toBe(ids[1]);
      for (const [index, id] of ids.entries()) {
        expect(await prisma.projectMedia.findUniqueOrThrow({ where: { id } }))
          .toMatchObject({ projectId, kind, status: "READY", ...dimensions[index] });
      }
    });

    if (hasAndroidSigner) await test.step("FULL submits a signed public APK directly for moderation", async () => {
      const { id: projectId } = await prisma.appProject.create({ data: {
        ownerId: builder.id, name: "Signed public beta", publisherName: "Aster Labs", slug: "public-" + run,
      } });
      const filePath = await withAndroidSigner(sign => full.stage(projectId, "APK", "public.apk", sign(true).path));
      const draft = await full.call("upload_build", {
        projectId, filePath, changelog: "Test offline route export.", visibility: "PUBLIC",
        category: "GAMES", testingFocus: "Test offline routes", requireVerifiedSeeker: true,
      });
      const releaseId = resultId(draft, "releaseId");
      expect(await full.call("publish_build", { projectId, releaseId })).toMatchObject({
        requiresHumanApproval: false, status: "COMPLETED",
      });
      expect(await prisma.betaListing.findUniqueOrThrow({ where: { releaseId } })).toMatchObject({
        mode: "PUBLIC", review: "PENDING", category: "GAMES",
      });
    });

    await test.step("Revoking FULL invalidates the running client", async () => {
      const response = await page.request.delete("/api/builder/ai/connections", {
        headers: { Origin: origin }, data: { id: fullId }, maxRedirects: 0,
      });
      const status = response.status();
      await response.dispose();
      expect(status).toBe(200);
      await full.expectDenied("get_connection", {}, "INVALID_CONNECTION");
      await full.expectDenied("create_invite", { ...published, label: "Revoked" }, "INVALID_CONNECTION");
      expect(await prisma.inviteLink.count({ where: published })).toBe(2);
    });

    const { projectId } = builder;
    const { mcp: ask } = await connect("ASK", projectId);
    await test.step("ASK cannot read or act on another app owned by the same builder", async () => {
      const { apps } = await ask.call("list_apps", {});
      expect(apps).toMatchObject([{ id: projectId }]);
      await ask.expectDenied("reserve_upload", { projectId: published.projectId, kind: "APK", fileName: "modes.apk" }, "ACCESS_DENIED");
      await ask.expectDenied("list_builds", { projectId: published.projectId }, "NOT_FOUND");
      await ask.expectDenied("create_invite", { ...published, label: "Outside scope" }, "ACCESS_DENIED");
    });

    async function beforeUpload(iconCount: number) {
      expect(await prisma.projectMedia.count({ where: { projectId } })).toBe(iconCount);
      expect(await prisma.releaseUploadSession.count({ where: { projectId } })).toBe(0);
      expect(await prisma.release.count({ where: { projectId } })).toBe(0);
      const objects = await storage.send(new ListObjectsV2Command({
        Bucket: bucket, Prefix: `projects/${projectId}/`, MaxKeys: 2,
      }));
      expect(objects.KeyCount).toBe(iconCount);
    }

    async function approvedUpload(tool: "upload_image" | "upload_build", input: typeof image | typeof build, file: Buffer) {
      const filePath = tool === "upload_image"
        ? await ask.stage(projectId, "ICON", "icon.png", file)
        : await ask.stage(projectId, "APK", "modes.apk", file);
      const args = { projectId, ...input, filePath };
      const proposal = await ask.call(tool, args);
      expect(proposal.requiresHumanApproval).toBe(true);
      const actionId = resultId(proposal, "actionId");
      const approved = { ...args, approvalId: actionId };
      const checkStatus = (status: string) => checkAction(ask, actionId, "prepare_upload", status);
      const checkStorage = () => beforeUpload(tool === "upload_image" ? 0 : 1);
      await checkStatus("PENDING");
      await ask.expectDenied(tool, approved, "UPLOAD_APPROVAL_REQUIRED");
      await checkStorage();
      await confirmAction(page, origin, actionId, proposal.reviewUrl, async () => {
        await expect(page.getByText(path.basename(filePath), { exact: true })).toBeVisible();
        await expect(page.locator("body")).not.toContainText(path.dirname(filePath));
        await expect(page.getByText(sha256(file), { exact: true })).toBeVisible();
      });
      await checkStatus("APPROVED");
      await checkStorage();
      const result = await ask.call(tool, approved);
      await checkStatus("COMPLETED");
      await ask.expectDenied(tool, approved, "UPLOAD_APPROVAL_REQUIRED");
      await checkStatus("COMPLETED");
      return result;
    }

    await test.step("ASK uploads the icon only once after explicit builder approval", async () => {
      await checkIcon(projectId, await approvedUpload("upload_image", image, icon));
    });
    await test.step("ASK uploads the APK only once after a separate approval, without publishing", async () => {
      await checkDraft(projectId, await approvedUpload("upload_build", build, apk));
      expect(await prisma.releaseUploadSession.count({ where: { projectId } })).toBe(1);
    });
  } finally {
    storage.destroy();
    await Promise.all([prisma.$disconnect(), ...clients.map(client => client.close())]);
  }
});
