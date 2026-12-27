import type { Prisma } from "@prisma/client";
import sharp from "sharp";
import { afterEach, expect, it, vi } from "vitest";
import { emailApp, emailLabel } from "@/src/features/notifications/email-app";
import { renderEmail } from "./email-template";
import { sendTransactionalEmail } from "./email";

const origin = "https://hub.example.test";
const to = "qa@example.test";
const { getObject } = vi.hoisted(() => ({ getObject: vi.fn() }));
vi.mock("@/src/lib/storage/s3", () => ({ getBucketName: () => "test", storageClient: { send: getObject } }));
vi.mock("@/src/lib/env", () => ({ getServerEnv: () => ({
  BETTER_AUTH_URL: "https://hub.example.test", RESEND_API_KEY: "re_mock", EMAIL_FROM: "test@example.test",
}) }));

afterEach(() => {
  vi.unstubAllGlobals();
  getObject.mockReset();
});

it("keeps the code out of the subject and preview, without creating an action link", () => {
  const { subject, html, text } = renderEmail({
    to, section: "Account", subject: "Your verification code", text: "Expires in 10 minutes.", code: "031452",
  }, origin);
  expect(subject).not.toContain("031452");
  expect(html.split("</div>")[0]).not.toContain("031452");
  expect(html).not.toContain("href=");
  expect(html).toContain("031452");
  expect(text).toContain("031452");
  expect(text).toContain("ignore this email");
});

it("escapes all labels and preserves both URL parameters in plain text and HTML", () => {
  const input = {
    to, section: "Account" as const, subject: "<Confirm>", text: 'Change to "you" & me?',
    actionLabel: "Verify <now>", actionUrl: origin + "/verify?t=a&cb=b",
  };
  const { html, text } = renderEmail(input, origin);
  expect(html).toContain("&lt;Confirm&gt;");
  expect(html).toContain("Verify &lt;now&gt;");
  expect(html).toContain("&quot;you&quot; &amp; me?");
  expect(html).toContain('href="' + origin + '/verify?t=a&amp;cb=b"');
  expect(text).toContain(input.actionUrl);
  expect(html).not.toContain("cid:");
});

it.each(["A\r\nBcc: other", "app.example.com", "team@example.com", "\u202ephi", "<b>", "x".repeat(81)])(
  "omits unsafe app labels: %s", value => expect(emailLabel(value)).toBe(""),
);

const listing = { name: "Me & You", category: "GAMES" as const, publisherName: "studio.skr", mediaIds: ["submitted"] };
const release = { projectId: "game", versionName: "v0.99.1" };
const media = { storageKey: "projects/game/media/submitted.webp", fileSizeBytes: 100n };

it("sends a thumbnail from the submitted icon inline with the two intended links and stable job key", async () => {
  const image = await sharp({ create: { width: 512, height: 512, channels: 3, background: "#123" } }).webp().toBuffer();
  const findFirst = vi.fn().mockResolvedValue({ ...media, fileSizeBytes: BigInt(image.byteLength) });
  const db = { projectMedia: { findFirst } } as unknown as Prisma.TransactionClient;
  getObject.mockResolvedValue({ Body: { transformToByteArray: async () => image }, ContentLength: image.byteLength });
  const app = await emailApp(db, listing, release);
  expect(findFirst.mock.calls[0][0].where).toMatchObject({
    projectId: "game", id: { in: ["submitted"] }, status: "READY", kind: "ICON", deletedAt: null,
  });
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: "email-id" }));
  vi.stubGlobal("fetch", request);
  const secondary = { label: "Manage build", url: origin + "/manage" };
  await sendTransactionalEmail({
    to, section: "Publishing", app, subject: app.label + " has been approved!", heading: "Your beta is approved",
    text: "Check enrollment.", footer: "You manage this app.", actionUrl: origin + "/beta/live", actionLabel: "View listing",
    notification: { key: "seekerhub/job" }, secondary,
  });
  expect(request).toHaveBeenCalledOnce();
  const init = request.mock.calls[0][1]!;
  expect(new Headers(init.headers).get("idempotency-key")).toBe("seekerhub/job");
  const payload = JSON.parse(String(init.body));
  expect(payload.subject).toBe("Me & You v0.99.1 has been approved!");
  expect(payload.html).toContain("Me &amp; You v0.99.1");
  expect(payload.html).toContain('src="cid:app-icon"');
  expect(payload.html).not.toContain(media.storageKey);
  for (const body of [payload.html, payload.text]) {
    expect(body).toContain("Games · studio.skr");
    expect(body).toContain(origin + "/beta/live");
    expect(body).toContain(secondary.url);
    expect(body).not.toContain("ignore this email");
  }
  expect(payload.attachments[0]).toMatchObject({ content_id: "app-icon", content_type: "image/jpeg" });
  expect(await sharp(Buffer.from(payload.attachments[0].content, "base64")).metadata()).toMatchObject({
    format: "jpeg", width: 104, height: 104,
  });
});

it("still identifies the app if storage is unavailable or the submitted icon was removed", async () => {
  const findFirst = vi.fn().mockResolvedValueOnce(media).mockResolvedValueOnce(null);
  const db = { projectMedia: { findFirst } } as unknown as Prisma.TransactionClient;
  getObject.mockRejectedValue(new Error("offline"));
  for (let i = 0; i < 2; i++) {
    const app = await emailApp(db, listing, release);
    expect(app.label).toBe("Me & You v0.99.1");
    expect(app.icon).toBeUndefined();
  }
  expect(getObject).toHaveBeenCalledOnce();
});
