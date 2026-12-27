import { constants, generateKeyPairSync, hash, sign, X509Certificate } from "node:crypto";
import { mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readApkSigner, readApkSignerDetails } from "../apk-signer.mjs";
import { apkFixture } from "@/tests/fixtures/apk";

const V2 = 0x7109871a;
const V3 = 0xf05368c0;
const empty = Buffer.alloc(0);
const concat = (...parts: Buffer[]) => Buffer.concat(parts);
function u32(n: number) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(n);
  return bytes;
}
const u64 = (n: number) => concat(u32(n), u32(0));
const field = (...parts: Buffer[]) => {
  const body = concat(...parts);
  return concat(u32(body.length), body);
};

// Minimal test-only DER envelopes for ephemeral self-signed X.509 certificates.
function der(tag: number, ...parts: Buffer[]) {
  const body = concat(...parts);
  const n = body.length;
  const size = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return concat(Buffer.from([tag, ...size]), body);
}

function identity(rsa: boolean, commonName = "Test", modulusLength = 2048) {
  const { privateKey, publicKey } = rsa
    ? generateKeyPairSync("rsa", { modulusLength })
    : generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ format: "der", type: "spki" });
  const algorithm = Buffer.from(rsa ? "300d06092a864886f70d01010b0500" : "300a06082a8648ce3d040302", "hex");
  const name = der(0x30, der(0x31, der(0x30, Buffer.from("0603550403", "hex"), der(0x0c, Buffer.from(commonName)))));
  const validity = der(0x30, der(0x17, Buffer.from("240101000000Z")), der(0x17, Buffer.from("490101000000Z")));
  const tbs = der(0x30, Buffer.from([2, 1, 1]), algorithm, name, validity, name, spki);
  const cert = der(0x30, tbs, algorithm, der(3, Buffer.from([0]), sign("sha256", tbs, privateKey)));
  const fingerprint = new X509Certificate(cert).fingerprint256.replaceAll(":", "").toLowerCase();
  return { privateKey, spki, cert, fingerprint };
}

const rsa = identity(true);
const ec = identity(false);
const sdk = concat(u32(28), u32(0x7fffffff));
const requiresV3 = field(u32(0xbeeff00d), u32(3));
const zip = apkFixture();
const centralOffset = zip.readUInt32LE(zip.length - 6);
const directory = zip.subarray(centralOffset, -22);

type Scheme = {
  id: number;
  key?: typeof rsa;
  cert?: Buffer;
  algorithm?: number;
  digestId?: number;
  attributes?: Buffer;
  signedSdk?: Buffer;
  outerSdk?: Buffer;
  extraSigner?: boolean;
  extraAlgorithm?: boolean;
  extraCertificate?: boolean;
  apksigPadding?: boolean;
  corruptSignature?: boolean;
  saltLength?: number;
};

function pair(id: number, value: Buffer) {
  return concat(u64(value.length + 4), u32(id), value);
}

function schemeBlock(options: Scheme, sections: Buffer[]) {
  const { id, key = rsa, cert = key.cert, algorithm = key.privateKey.asymmetricKeyType === "rsa" ? 0x0103 : 0x0201 } = options;
  const digestName = [0x0102, 0x0104, 0x0202].includes(algorithm) ? "sha512" : "sha256";
  const chunks: Buffer[] = [];
  for (const section of sections) {
    for (let i = 0; i < section.length; i += 2 ** 20) {
      const bytes = section.subarray(i, i + 2 ** 20);
      chunks.push(hash(digestName, concat(Buffer.of(0xa5), field(bytes)), "buffer"));
    }
  }
  const digest = hash(digestName, concat(Buffer.of(0x5a), u32(chunks.length), ...chunks), "buffer");
  const record = field(u32(options.digestId ?? algorithm), field(digest));
  const data = concat(
    field(record, options.extraAlgorithm ? record : empty),
    field(field(cert), options.extraCertificate ? field(cert) : empty),
    id === V3 ? options.signedSdk ?? sdk : empty,
    field(options.attributes ?? empty),
    options.apksigPadding ? field() : empty,
  );
  const signature = sign(digestName, data, [0x0101, 0x0102].includes(algorithm)
    ? { key: key.privateKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: options.saltLength ?? digest.length }
    : key.privateKey);
  if (options.corruptSignature) signature[0] ^= 1;
  const signed = field(u32(algorithm), field(signature));
  const signer = field(
    field(data), id === V3 ? options.outerSdk ?? sdk : empty,
    field(signed, options.extraAlgorithm ? signed : empty), field(key.spki),
  );
  return pair(id, field(signer, options.extraSigner ? signer : empty));
}

function apk(schemes: Scheme[], padding = 0, comment = empty) {
  const payload = concat(zip.subarray(0, centralOffset), Buffer.alloc(padding));
  const eocd = concat(zip.subarray(-22), comment);
  eocd.writeUInt16LE(comment.length, 20);
  eocd.writeUInt32LE(payload.length, 16);
  const pairs = concat(...schemes.map((scheme) => schemeBlock(scheme, [payload, directory, eocd])),
    pair(0x42726577, Buffer.alloc(16)));
  const length = u64(pairs.length + 24);
  const block = concat(length, pairs, length, Buffer.from("APK Sig Block 42"));
  eocd.writeUInt32LE(payload.length + block.length, 16);
  return concat(payload, block, directory, eocd);
}

async function inspect(bytes: Buffer) {
  const dir = await mkdtemp(join(tmpdir(), "seekerhub-signer-"));
  const path = join(dir, "test.apk");
  try {
    await writeFile(path, bytes, { flag: "wx" });
    return await readApkSigner(path);
  } finally {
    await unlink(path);
    await rmdir(dir);
  }
}

describe("readApkSigner", () => {
  it("verifies RSA-3072 on v2 and v3 and still rejects mismatched content", async () => {
    const key = identity(true, "Release", 3072);
    const bytes = apk([{ id: V2, key, attributes: requiresV3 }, { id: V3, key }]);
    await expect(inspect(bytes)).resolves.toBe(key.fingerprint);
    bytes[30] ^= 1;
    await expect(inspect(bytes)).resolves.toBeNull();
  }, 20_000);

  it("recognizes the Android Debug subject only on a verified signing certificate", async () => {
    const key = identity(true, "Android Debug");
    const dir = await mkdtemp(join(tmpdir(), "seekerhub-signing-hint-"));
    const path = join(dir, "snapshot.apk");
    try {
      await writeFile(path, apk([{ id: V2, key }]));
      expect(await readApkSignerDetails(path)).toEqual({ signerSha256: key.fingerprint, androidDebugCertificate: true });
      await writeFile(path, apk([{ id: V2, key, corruptSignature: true }]));
      expect(await readApkSignerDetails(path)).toBeNull();
      await writeFile(path, apk([{ id: V2 }]));
      expect(await readApkSignerDetails(path)).toEqual({ signerSha256: rsa.fingerprint, androidDebugCertificate: false });
    } finally {
      await unlink(path);
      await rmdir(dir);
    }
  });

  it.each([0x0101, 0x0102, 0x0103, 0x0104])("verifies v2 RSA algorithm %i", async (algorithm) => {
    await expect(inspect(apk([{ id: V2, algorithm }]))).resolves.toBe(rsa.fingerprint);
  });

  it.each([0x0201, 0x0202])("verifies v3 ECDSA algorithm %i", async (algorithm) => {
    await expect(inspect(apk([{ id: V3, key: ec, algorithm }]))).resolves.toBe(ec.fingerprint);
  });

  it("verifies both schemes and restarts chunking at section boundaries", async () => {
    const bytes = apk([{ id: V2, attributes: requiresV3, apksigPadding: true }, { id: V3, algorithm: 0x0104 }], 2 ** 20);
    await expect(inspect(bytes)).resolves.toBe(rsa.fingerprint);
    bytes[2 ** 20 + 1] ^= 1;
    await expect(inspect(bytes)).resolves.toBeNull();
  });

  it("does not trust markers or missing files", async () => {
    await expect(inspect(zip)).resolves.toBeNull();
    await expect(inspect(apkFixture(Buffer.from("APK Sig Block 42")))).resolves.toBeNull();
    await expect(readApkSigner("")).resolves.toBeNull();
  });

  it("authenticates the entire EOCD including a maximum-size ZIP comment", async () => {
    const bytes = apk([{ id: V3 }], 0, Buffer.alloc(65535, 65));
    await expect(inspect(bytes)).resolves.toBe(rsa.fingerprint);
    bytes[bytes.length - 1] ^= 1;
    await expect(inspect(bytes)).resolves.toBeNull();
  });

  const invalid: [string, Scheme[]][] = [
    ["no supported block", []],
    ["duplicate block", [{ id: V2 }, { id: V2 }]],
    ["v3.1", [{ id: V3 }, { id: 0x1b93ad61 }]],
    ["two signers", [{ id: V2, extraSigner: true }]],
    ["two certificates", [{ id: V3, extraCertificate: true }]],
    ["two algorithms", [{ id: V2, extraAlgorithm: true }]],
    ["changed signature", [{ id: V2, corruptSignature: true }]],
    ["bad v3 alongside valid v2", [{ id: V2 }, { id: V3, corruptSignature: true }]],
    ["bad v2 alongside valid v3", [{ id: V3 }, { id: V2, corruptSignature: true }]],
    ["different certificates", [{ id: V2 }, { id: V3, key: ec }]],
    ["wrong public key for certificate", [{ id: V2, cert: ec.cert }]],
    ["trailing certificate bytes", [{ id: V2, cert: concat(rsa.cert, u32(0)) }]],
    ["stripped v3", [{ id: V2, attributes: requiresV3 }]],
    ["rotation", [{ id: V3, attributes: field(u32(0x3ba06f8c)) }]],
    ["inconsistent SDKs", [{ id: V3, signedSdk: concat(u32(29), u32(0x7fffffff)) }]],
    ["restricted SDKs", [{ id: V3, signedSdk: concat(u32(28), u32(31)), outerSdk: concat(u32(28), u32(31)) }]],
    ["digest algorithm mismatch", [{ id: V2, digestId: 0x0101 }]],
    ["unsupported algorithm", [{ id: V2, algorithm: 0x0301 }]],
    ["RSA signature labeled as EC", [{ id: V3, algorithm: 0x0201 }]],
    ["wrong PSS salt size", [{ id: V2, algorithm: 0x0101, saltLength: 0 }]],
  ];
  it.each(invalid)("rejects %s", async (_, schemes) => {
    await expect(inspect(apk(schemes))).resolves.toBeNull();
  });

  it.each([
    ["payload", 32], ["directory", -23], ["EOCD", -14], ["directory offset", -6],
    ["block size", centralOffset], ["pair size", centralOffset + 15],
    ["signers length", centralOffset + 23], ["magic", -23 - directory.length],
  ] as const)("rejects modified %s", async (_, index) => {
    const bytes = apk([{ id: V2 }]);
    bytes[index < 0 ? bytes.length + index : index] ^= 0x80;
    await expect(inspect(bytes)).resolves.toBeNull();
  });

  it("rejects truncation, trailing data and oversized uint64 lengths", async () => {
    const bytes = apk([{ id: V2 }]);
    await expect(inspect(bytes.subarray(0, -1))).resolves.toBeNull();
    await expect(inspect(concat(bytes, Buffer.of(0)))).resolves.toBeNull();
    bytes.fill(255, bytes.length - 22 - directory.length - 24, bytes.length - 22 - directory.length - 16);
    await expect(inspect(bytes)).resolves.toBeNull();
  });
});
