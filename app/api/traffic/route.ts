import { z } from "zod";
import { batchLimit, sources, surfaces } from "@/src/features/impact/dimensions";
import { recordTraffic } from "@/src/features/impact/queries";
import { getServerEnv } from "@/src/lib/env";
import { AppError } from "@/src/lib/errors";
import { readBoundedJson } from "@/src/lib/bounded-json";
import { consumeRateLimit } from "@/src/lib/rate-limit";

const batch = z.array(z.tuple([z.enum(surfaces), z.enum(sources)])).min(1).max(batchLimit);
const maxBytes = 512;

export async function POST(request: Request) {
  const { headers } = request;
  if (headers.get("dnt") === "1" || headers.get("sec-gpc") === "1") return new Response(null, { status: 204 });
  const site = headers.get("sec-fetch-site");
  const origin = headers.get("origin");
  // A no-referrer POST can carry a serialized null origin. Require Fetch Metadata in that case.
  const privatePost = origin === "null" && site === "same-origin";
  if ((site && site !== "same-origin") || (!privatePost && origin !== new URL(getServerEnv().BETTER_AUTH_URL).origin)) {
    return new Response(null, { status: 403 });
  }
  if (new URL(request.url).search || headers.get("content-type") !== "application/json") {
    return new Response(null, { status: 400 });
  }
  const events = batch.safeParse(await readBoundedJson(request, maxBytes).catch(() => null)).data;
  if (!events) return new Response(null, { status: 400 });

  try {
    const now = new Date();
    const windowMs = 60_000;
    // One salted bucket across all sources and surfaces. Rotate the key each minute.
    await consumeRateLimit({
      request, action: "traffic.batch", scope: `traffic:${Math.floor(now.getTime() / windowMs)}`,
      limit: 20, windowMs,
    });
    await recordTraffic(events, now);
    return new Response(null, { status: 204 });
  } catch (error) {
    return new Response(null, { status: error instanceof AppError && error.status === 429 ? 429 : 503 });
  }
}
