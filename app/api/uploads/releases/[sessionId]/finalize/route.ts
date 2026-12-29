import { NextResponse } from "next/server";
import { finalizeReleaseUpload } from "@/src/features/releases/finalize-upload";
import { apiError } from "@/src/lib/errors";
import { requireBuilderApiSession } from "@/src/lib/session";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  try {
    const session = await requireBuilderApiSession(request);
    const { sessionId } = await params;
    return NextResponse.json(await finalizeReleaseUpload(session.user.id, sessionId));
  } catch (error) {
    return apiError(error, "Unable to finalize release upload.");
  }
}
