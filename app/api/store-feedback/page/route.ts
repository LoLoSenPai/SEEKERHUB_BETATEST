import { openBetasEnabled } from "@/src/features/betas/policy";
import { publicFeedbackId } from "@/src/features/store-feedback/catalog";
import { dapportTarget } from "@/src/features/store-feedback/dapport";
import { dapportBridgeEnabled } from "@/src/features/store-feedback/enabled";

export async function GET(request: Request) {
  const headers = { "cache-control": "no-store" };
  if (!dapportBridgeEnabled() || !openBetasEnabled()) return new Response(null, { status: 404, headers });
  const params = new URL(request.url).searchParams;
  const app = params.size === 2 && dapportTarget(Object.fromEntries(params));
  if (!app) return new Response(null, { status: 400, headers });
  // Missing, private and suspended pages are indistinguishable to Dapport.
  return Response.json({ ...app, liveId: await publicFeedbackId(app) }, { headers });
}
