import { z } from "zod";
import { readBoundedJson } from "@/src/lib/bounded-json";
import { dapportBridgeEnabled } from "./enabled";
import { packageName, storeIdentity } from "./verification";

const appIdentity = storeIdentity.pick({ appMint: true }).extend({ packageName });
const listing = appIdentity.extend({ slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/) });
const origin = "https://dapport.app";
type Identity = z.input<typeof appIdentity>;

export function dapportTarget(query: Record<string, unknown>) {
  const result = appIdentity.safeParse(query);
  return result.success ? result.data : null;
}

export async function distributionUrl(input: Identity) {
  if (!dapportBridgeEnabled()) return null;
  const app = dapportTarget(input);
  if (!app) return null;
  try {
    const url = new URL("/api/v1/integrations/seekerhub/listing", origin);
    url.search = new URLSearchParams({ appMint: app.appMint, packageName: app.packageName }).toString();
    const response = await fetch(url, {
      signal: AbortSignal.timeout(2200), redirect: "error", cache: "no-store", credentials: "omit",
    });
    if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) return null;
    const result = listing.parse(await readBoundedJson(response, 1024));
    if (result.packageName !== app.packageName || result.appMint !== app.appMint) return null;
    // Link to the public catalogue, not the binary. Dapport rechecks consent on open.
    return origin + "/apps/" + result.slug;
  } catch {
    return null;
  }
}
