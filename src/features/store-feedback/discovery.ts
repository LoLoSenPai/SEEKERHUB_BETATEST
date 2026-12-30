import { randomUUID } from "node:crypto";
import { z } from "zod";
import { readBoundedJson } from "@/src/lib/bounded-json";
import { AppError } from "@/src/lib/errors";
import { packageName, requireStoreVerification, storeIdentity } from "./verification";

export const lookup = storeIdentity.partial({ appMint: true });
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}\p{Cf}]*$/u);
const responseSchema = z.strictObject({
  protocol: z.literal(1), wallet: storeIdentity.shape.wallet, requestId: z.uuidv4(), partial: z.boolean(),
  apps: z.array(z.strictObject({
    appMint: storeIdentity.shape.appMint, packageName, name: text(80),
    description: z.string().trim().max(500).nullable(),
  })).max(20),
});

export async function discoverStoreApps(input: z.input<typeof lookup>) {
  requireStoreVerification();
  const { wallet, appMint } = lookup.parse(input);
  const requestId = randomUUID();
  try {
    const response = await fetch("https://dapport.app/api/v1/integrations/seekerhub/discover", {
      method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60_000),
      headers: { "content-type": "application/json", authorization: "Bearer " + process.env.SEEKERHUB_VERIFICATION_SECRET },
      body: JSON.stringify({ protocol: 1, requestId, wallet, appMint }),
    });
    if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
      throw new Error();
    }
    const result = responseSchema.parse(await readBoundedJson(response, 96 * 1024));
    if (result.wallet !== wallet || result.requestId !== requestId ||
        (appMint && result.apps.some(app => app.appMint !== appMint)) ||
        new Set(result.apps.map(app => app.appMint)).size !== result.apps.length) throw new Error();
    return { apps: result.apps, partial: result.partial };
  } catch {
    throw new AppError("App search is unavailable. Try again or look up a single App NFT.", 503, "STORE_SEARCH_UNAVAILABLE");
  }
}
