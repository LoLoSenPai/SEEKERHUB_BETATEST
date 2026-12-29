import { authenticate } from "@/src/features/ai/connections";
import { readTools, uploadTools, type Action } from "@/src/features/ai/permissions";
import { getAction, propose } from "@/src/features/ai/proposals";
import { readTool } from "@/src/features/ai/read";
import { aiUpload } from "@/src/features/ai/uploads";
import { readBoundedJson } from "@/src/lib/bounded-json";
import { apiError, AppError } from "@/src/lib/errors";

export const maxDuration = 300;

export async function POST(request: Request, { params }: { params: Promise<{ tool: string }> }) {
  try {
    const { tool } = await params;
    const grant = await authenticate(request, tool);
    if (tool === "upload_image") return await aiUpload(tool, request, grant);
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
      throw new AppError("Use application/json.", 415, "JSON_REQUIRED");
    }
    const input = await readBoundedJson(request, 64 * 1024);
    if (uploadTools.includes(tool)) {
      const upload = new Request(request.url, { method: "POST", body: JSON.stringify(input) });
      return await aiUpload(tool, upload, grant);
    }
    const result = readTools.includes(tool) ? await readTool(tool, input, grant)
      : tool === "get_action" ? await getAction(input, grant)
      : await propose(tool as Action, input, grant, request);
    return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
