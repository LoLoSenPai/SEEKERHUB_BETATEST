import { randomUUID } from "node:crypto";
import { isAddress } from "@solana/kit";
import { z } from "zod";
import { readBoundedJson } from "@/src/lib/bounded-json";
import { AppError } from "@/src/lib/errors";

const endpoint = "https://dapport.app/api/v1/integrations/seekerhub/verify";
const address = z.string().min(32).max(44).refine(isAddress);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
export const packageName = z.string().max(255).regex(/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/);

export const storeIdentity = z.object({ appMint: address, wallet: address }).strict();
// Presentation is optional. A broken image must never invalidate a publisher.
const image = z.string().max(2048)
  .regex(/^https:\/\/(?:r2\.)?(?:solanaappstore|solanamobiledappstore)\.com\/[A-Za-z0-9_./-]+$/)
  .nullable().catch(null);
const listing = z.object({
  description: z.string().trim().min(1).max(10_000).refine(s => !s.includes("\0")).nullable().catch(null),
  icon: image,
  banner: image,
  screenshots: z.array(image).transform(values => values.filter(url => url !== null).slice(0, 8)).catch([]),
});

const evidence = storeIdentity.extend({
  protocol: z.literal(1),
  requestId: z.uuidv4(),
  checkedAt: z.iso.datetime().transform((value) => new Date(value)),
  authority: z.enum(["metadata_update_authority", "collection_authority"]),
  packageName,
  versionCode: z.int32().positive(),
  versionName: z.string().trim().min(1).max(128),
  listingMint: address,
  apkSha256: digest,
  certificateSha256: digest,
  verifiedListing: z.literal(true).optional(),
  listingName: z.string().trim().min(1).max(100).regex(/^[^\p{Cc}\p{Cf}]+$/u).optional().catch(undefined),
  listing: listing.optional().catch(undefined),
}).strict();

export type StoreEvidence = z.infer<typeof evidence>;
export type VerificationResult =
  | { ok: true; evidence: StoreEvidence }
  | { ok: false; reason: "NOT_AUTHORITY" | "NOT_LISTED" | "UNAVAILABLE" };

export function storeVerificationEnabled() {
  return /^[0-9a-f]{64}$/.test(process.env.SEEKERHUB_VERIFICATION_SECRET ?? "");
}

export function requireStoreVerification() {
  if (!storeVerificationEnabled()) {
    throw new AppError("Store verification is not configured.", 503, "STORE_DISABLED");
  }
}

// Only explicit negative evidence can suspend a link. Never expose upstream errors.
export async function verifyStoreIdentity(identity: z.input<typeof storeIdentity>): Promise<VerificationResult> {
  const { appMint, wallet } = storeIdentity.parse(identity);
  requireStoreVerification();
  const requestId = randomUUID();
  const start = Date.now();
  const unavailable = { ok: false, reason: "UNAVAILABLE" } as const;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: { "content-type": "application/json", authorization: "Bearer " + process.env.SEEKERHUB_VERIFICATION_SECRET },
      body: JSON.stringify({ appMint, wallet, requestId }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) return unavailable;
    const body = await readBoundedJson(response, 64 * 1024);
    if (response.status !== 200) {
      const result = z.strictObject({ code: z.enum(["NOT_AUTHORITY", "NOT_LISTED"]) }).safeParse(body);
      if (result.success && response.status === (result.data.code === "NOT_AUTHORITY" ? 403 : 404)) {
        return { ok: false, reason: result.data.code };
      }
      return unavailable;
    }
    const data = evidence.parse(body);
    if (data.requestId !== requestId || data.appMint !== appMint || data.wallet !== wallet ||
        data.checkedAt.getTime() < start - 30_000 || data.checkedAt.getTime() > Date.now() + 30_000) {
      return unavailable;
    }
    return { ok: true, evidence: data };
  } catch {
    return unavailable;
  }
}
