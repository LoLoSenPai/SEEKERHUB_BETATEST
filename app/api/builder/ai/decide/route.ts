import { browserOwner } from "@/src/features/ai/connections";
import { decide } from "@/src/features/ai/proposals";
import { apiError } from "@/src/lib/errors";
import { readBoundedJson } from "@/src/lib/bounded-json";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const userId = await browserOwner(request);
    const result = await decide(request, userId, await readBoundedJson(request, 1024));
    return Response.json(result);
  } catch (error) {
    return apiError(error);
  }
}
