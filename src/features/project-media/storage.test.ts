import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ send: vi.fn(), sign: vi.fn() }));
vi.mock("@/src/lib/storage/s3", () => ({ storageClient: { send: mocks.send }, getBucketName: () => "existing-private-bucket" }));
vi.mock("@aws-sdk/s3-request-presigner", () => ({ getSignedUrl: mocks.sign }));
import { createSignedMediaUrl, uploadNormalizedMedia } from "@/src/lib/storage/project-media";

beforeEach(() => vi.resetAllMocks());
describe("private media S3 transport", () => {
  it("only reuses approved public artwork within a short browser-only window", async () => {
    const now = vi.spyOn(Date, "now");
    try {
      for (const ms of [60_001, 89_999, 90_000]) {
        now.mockReturnValue(ms);
        await createSignedMediaUrl("projects/p/media/id.webp", "approved-public");
      }
      expect(mocks.sign.mock.calls.map(([, , options]) => options.signingDate.getTime())).toEqual([60_000, 60_000, 90_000]);
      for (const [, command, options] of mocks.sign.mock.calls) {
        expect(command.input.ResponseCacheControl).toBe("private, max-age=30, must-revalidate");
        expect(options.expiresIn).toBe(60);
      }
    } finally { now.mockRestore(); }
  });
  it("uses immutable bounded PUT with inline WebP, without any public ACL", async () => {
    await uploadNormalizedMedia("projects/p/media/id.webp", Buffer.from("webp"));
    expect(mocks.send.mock.calls[0][0].input).toMatchObject({ Bucket: "existing-private-bucket", Key: "projects/p/media/id.webp", ContentType: "image/webp", ContentDisposition: "inline", ContentLength: 4, CacheControl: "private, no-store", IfNoneMatch: "*" });
    expect(mocks.send.mock.calls[0][0].input).not.toHaveProperty("ACL");
    await expect(uploadNormalizedMedia("projects/p/inspected-apks/id/release.apk", Buffer.from("webp"))).rejects.toThrow("Invalid media storage key");
  });
  it("never uses APK attachment responses and signs only short-lived inline image GETs", async () => {
    await createSignedMediaUrl("projects/p/media/id.webp");
    const [, command, options] = mocks.sign.mock.calls[0];
    expect(command.input).toEqual({ Bucket: "existing-private-bucket", Key: "projects/p/media/id.webp", ResponseContentType: "image/webp", ResponseContentDisposition: "inline", ResponseCacheControl: "private, no-store" });
    expect(options).toEqual({ expiresIn: 60 });
  });
});
