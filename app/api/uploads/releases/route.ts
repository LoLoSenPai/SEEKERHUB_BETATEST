import { NextResponse } from "next/server";
import { startReleaseUpload } from "@/src/features/releases/start-upload";
import { apiError } from "@/src/lib/errors";
import { requireBuilderApiSession } from "@/src/lib/session";

export async function POST(request: Request) {
  try {
    const session = await requireBuilderApiSession(request);
    return NextResponse.json(await startReleaseUpload(request, session.user.id));
  } catch (error) {
    return apiError(error, "Unable to create upload session.");
  }
}
