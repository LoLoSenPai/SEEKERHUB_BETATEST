import { NextResponse } from "next/server";
import { requireBuilderApiSession } from "@/src/lib/session";
import { apiError } from "@/src/lib/errors";
import { publishReleaseInputSchema } from "@/src/features/releases/publish-input";

import { publishFromDashboard } from "@/src/features/releases/publish-from-dashboard";

export const maxDuration = 60;

export async function POST(request: Request, { params }: { params: Promise<{ releaseId: string }> }) {
  try {
    const session = await requireBuilderApiSession(request);
    const { releaseId } = await params;
    const input = publishReleaseInputSchema.parse(await request.json());
    const { path, inviteId } = await publishFromDashboard(session.user.id, releaseId, input);
    const inviteQuery = inviteId ? `&invite=${encodeURIComponent(inviteId)}` : "";
    return NextResponse.json({ releaseId, redirectTo: `${path}/releases/${releaseId}?published=1${inviteQuery}` });
  } catch (error) {
    return apiError(error, "Unable to publish this draft. Your APK is saved; you can try again.");
  }
}
