// Native ESM: the isolated APK worker cannot depend on a TypeScript loader.
import assert from "node:assert/strict";
import { constants, createHash, createPublicKey, verify, X509Certificate } from "node:crypto";
import { open } from "node:fs/promises";

/** @typedef {import("node:fs/promises").FileHandle} FileHandle */

// https://source.android.com/docs/security/features/apksigning/v2
// https://source.android.com/docs/security/features/apksigning/v3
const V2 = 0x7109871a;
const V3 = 0xf05368c0;
const V31 = 0x1b93ad61;
const STRIPPING_PROTECTION = 0xbeeff00d;
const MAGIC = Buffer.from("APK Sig Block 42");
const CHUNK = 1024 * 1024;
const MAX_BLOCK = 1024 * 1024;
const EOCD_SIZE = 22;

/** @param {FileHandle} file @param {number} position @param {Buffer} target */
async function readInto(file, position, target) {
  let offset = 0;
  while (offset < target.length) {
    const { bytesRead } = await file.read(target, offset, target.length - offset, position + offset);
    assert(bytesRead > 0);
    offset += bytesRead;
  }
  return target;
}

// Each nested reader is confined to its parent field. Never allocate from a field length.
class Reader {
  /** @param {Buffer} bytes */
  constructor(bytes) {
    this.rest = bytes;
  }

  /** @param {number} length */
  take(length) {
    assert(length <= this.rest.length);
    const bytes = this.rest.subarray(0, length);
    this.rest = this.rest.subarray(length);
    return bytes;
  }

  uint() {
    return this.take(4).readUInt32LE();
  }

  field() {
    return this.take(this.uint());
  }

  end() {
    assert(this.rest.length === 0);
  }
}

/** @param {Buffer} bytes */
function onlyField(bytes) {
  const reader = new Reader(bytes);
  const value = reader.field();
  reader.end();
  return value;
}

/** @param {FileHandle} file @param {number} size */
async function readEocd(file, size) {
  const end = await readInto(file, size - EOCD_SIZE, Buffer.alloc(EOCD_SIZE));
  if (end.readUInt32LE() === 0x06054b50 && end.readUInt16LE(20) === 0) return end;
  // A ZIP comment is at most 65535 bytes and must end exactly at EOF.
  const maxComment = Math.min(0xffff, size - EOCD_SIZE - 30 - 32 - 46);
  const tail = await readInto(file, size - EOCD_SIZE - maxComment, Buffer.alloc(EOCD_SIZE + maxComment));
  for (let i = maxComment - 1; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50 && tail.readUInt16LE(i + 20) === maxComment - i) {
      return tail.subarray(i);
    }
  }
  throw new Error("Missing ZIP end record");
}

/** @param {FileHandle} file @param {number} size */
async function readLayout(file, size) {
  const eocd = await readEocd(file, size);
  const eocdOffset = size - eocd.length;
  const entries = eocd.readUInt16LE(10);
  assert(eocd.readUInt32LE(4) === 0 && entries === eocd.readUInt16LE(8));
  assert(entries > 0 && entries < 0xffff);
  const directorySize = eocd.readUInt32LE(12);
  const directory = eocd.readUInt32LE(16);
  assert(directory >= 30 + 32 && directorySize >= 46 * entries && directory + directorySize === eocdOffset);
  const locator = await readInto(file, eocdOffset - 20, Buffer.alloc(4));
  assert(locator.readUInt32LE() !== 0x07064b50); // ZIP64
  const footer = await readInto(file, directory - 24, Buffer.alloc(28));
  assert(footer.readUInt32LE(24) === 0x02014b50 && footer.subarray(8, 24).equals(MAGIC));
  const blockSize = footer.readBigUInt64LE();
  assert(blockSize >= 24n && blockSize + 8n <= BigInt(MAX_BLOCK));
  const blockStart = directory - Number(blockSize) - 8;
  assert(blockStart >= 30);
  const header = await readInto(file, 0, Buffer.alloc(4));
  assert(header.readUInt32LE() === 0x04034b50);
  const pairs = new Reader(await readInto(file, blockStart, Buffer.alloc(Number(blockSize) - 16)));
  assert(pairs.take(8).readBigUInt64LE() === blockSize);
  /** @type {Map<number, Buffer>} */
  const schemes = new Map();
  let count = 0;
  while (pairs.rest.length) {
    count++;
    assert(count <= 128);
    const length = pairs.take(8).readBigUInt64LE();
    assert(length >= 4n && length <= BigInt(pairs.rest.length));
    const pair = new Reader(pairs.take(Number(length)));
    const id = pair.uint();
    assert(id !== V31);
    if (id !== V2 && id !== V3) continue; // e.g. verity padding
    assert(!schemes.has(id));
    schemes.set(id, pair.rest);
  }
  assert(schemes.size > 0);
  // Android hashes the EOCD as if the signing block had not been inserted.
  eocd.writeUInt32LE(blockStart, 16);
  return { blockStart, directory, directorySize, eocd, schemes };
}

/** @param {number} id @param {Buffer} spki @param {Buffer} data @param {Buffer} signature */
function verifySignature(id, spki, data, signature) {
  assert(spki.length <= 4096 && signature.length <= 2048);
  const key = createPublicKey({ format: "der", type: "spki", key: spki });
  assert(key.export({ format: "der", type: "spki" }).equals(spki));
  const details = key.asymmetricKeyDetails;
  const hash = [0x0102, 0x0104, 0x0202].includes(id) ? "sha512" : "sha256";
  if (id === 0x0201 || id === 0x0202) {
    assert(key.asymmetricKeyType === "ec" && ["prime256v1", "secp384r1", "secp521r1"].includes(details?.namedCurve ?? ""));
    assert(verify(hash, data, key, signature));
  } else {
    assert([0x0101, 0x0102, 0x0103, 0x0104].includes(id));
    assert(key.asymmetricKeyType === "rsa" && [2048, 3072, 4096, 8192, 16384].includes(details?.modulusLength ?? 0));
    const options = id <= 0x0102
      ? { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST }
      : { key, padding: constants.RSA_PKCS1_PADDING };
    assert(verify(hash, data, options, signature));
  }
  return hash;
}

/** @param {number} scheme @param {Buffer} value @param {boolean} hasV3 */
function verifySigner(scheme, value, hasV3) {
  const signer = new Reader(onlyField(onlyField(value)));
  const signedData = signer.field();
  const sdk = scheme === V3 ? signer.take(8) : null;
  const signatures = new Reader(onlyField(signer.field()));
  const algorithm = signatures.uint();
  const signature = signatures.field();
  signatures.end();
  const spki = signer.field();
  signer.end();
  const hash = verifySignature(algorithm, spki, signedData, signature);

  const data = new Reader(signedData);
  const digests = new Reader(onlyField(data.field()));
  assert(digests.uint() === algorithm);
  const digest = digests.field();
  digests.end();
  assert(digest.length === (hash === "sha256" ? 32 : 64));
  const der = onlyField(data.field());
  assert(der.length <= 65536 && der[0] === 0x30);
  const certificate = new X509Certificate(der);
  assert(certificate.raw.equals(der));
  assert(certificate.publicKey.export({ format: "der", type: "spki" }).equals(spki));
  if (sdk) {
    // No target device: accept only a single range covering all v3 platforms.
    assert(data.take(8).equals(sdk));
    assert(sdk.readUInt32LE() > 0 && sdk.readUInt32LE() <= 28 && sdk.readUInt32LE(4) === 0x7fffffff);
  }
  const attributes = data.field();
  if (attributes.length) {
    assert(scheme === V2 && hasV3);
    const attribute = new Reader(onlyField(attributes));
    assert(attribute.uint() === STRIPPING_PROTECTION && attribute.uint() === 3);
    attribute.end();
  }
  // AOSP apksig V2SchemeSigner also emits one final length-prefixed empty field.
  if (scheme === V2 && data.rest.length) assert(data.uint() === 0);
  data.end();
  return { hash, digest, der };
}

/** @param {number} tag @param {number} size */
function prefix(tag, size) {
  const bytes = Buffer.alloc(5);
  bytes[0] = tag;
  bytes.writeUInt32LE(size, 1);
  return bytes;
}

/** @param {FileHandle} file @param {Awaited<ReturnType<typeof readLayout>>} layout */
async function verifyContents(file, layout) {
  const { schemes, blockStart, directory, directorySize, eocd } = layout;
  const chunks = Math.ceil(blockStart / CHUNK) + Math.ceil(directorySize / CHUNK) + 1;
  const signers = Array.from(schemes, ([id, value]) => {
    const signer = verifySigner(id, value, schemes.has(V3));
    return { ...signer, root: createHash(signer.hash).update(prefix(0x5a, chunks)) };
  });
  const certificate = signers[0].der;
  assert(signers.every(({ der }) => der.equals(certificate)));
  /** @param {Buffer} bytes */
  const addChunk = (bytes) => {
    const header = prefix(0xa5, bytes.length);
    for (const { hash, root } of signers) {
      root.update(createHash(hash).update(header).update(bytes).digest());
    }
  };
  // Chunk boundaries restart for each of the three protected ZIP sections.
  const buffer = Buffer.alloc(Math.min(CHUNK, Math.max(blockStart, directorySize)));
  for (const [start, length] of [[0, blockStart], [directory, directorySize]]) {
    for (let offset = 0; offset < length; offset += CHUNK) {
      const target = buffer.subarray(0, Math.min(CHUNK, length - offset));
      addChunk(await readInto(file, start + offset, target));
    }
  }
  addChunk(eocd);
  for (const { root, digest } of signers) assert(root.digest().equals(digest));
  // The subject is only a warning signal for the default Android debug
  // certificate, never evidence of ownership or of a production build.
  const subject = new X509Certificate(certificate).subject;
  return {
    signerSha256: createHash("sha256").update(certificate).digest("hex"),
    androidDebugCertificate: /^CN=Android Debug$/im.test(subject),
  };
}

/**
 * For an immutable local snapshot in a Node worker. Verifies the v2/v3 signature
 * and protected bytes, not ZIP entries, manifest, installability or publisher trust.
 * One certificate and one RSA/ECDSA signature per scheme, no rotation or fallback.
 * null means invalid, unsupported or unreadable; never treat it as a continuity match.
 * @param {string} filePath
 * @returns {Promise<{ signerSha256: string; androidDebugCertificate: boolean } | null>}
 */
export async function readApkSignerDetails(filePath) {
  try {
    const file = await open(filePath, "r");
    try {
      const before = await file.stat({ bigint: true });
      assert(before.isFile() && before.size >= 130n && before.size < 0xffffffffn);
      const layout = await readLayout(file, Number(before.size));
      const details = await verifyContents(file, layout);
      const after = await file.stat({ bigint: true });
      assert(before.size === after.size && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs);
      return details;
    } finally {
      await file.close();
    }
  } catch {
    return null;
  }
}

/** @param {string} filePath */
export async function readApkSigner(filePath) {
  return (await readApkSignerDetails(filePath))?.signerSha256 ?? null;
}
