import { expect, it } from "vitest";
import { inspectApkFile } from "@/src/lib/apk";
import { readApkSigner } from "../apk-signer.mjs";
import { hasAndroidSigner, withAndroidSigner } from "../../../tests/fixtures/android-signer";

it.skipIf(!hasAndroidSigner)("matches the installed Android SDK apksigner for v2 and v2+v3", async () => {
  await withAndroidSigner(async (sign) => {
    let first: string | undefined;
    for (const v3 of [false, true]) {
      const { name, path, signerSha256 } = sign(v3);
      first ??= signerSha256;
      expect(signerSha256).toBe(first);
      await expect(readApkSigner(path), name).resolves.toBe(first);
      await expect(inspectApkFile(path), name).resolves.toMatchObject({
        packageName: "invalid.example.signerfixture", hasApkSignature: true, signerSha256: first,
      });
    }
  });
}, 90_000);
