import { z } from "zod";
import { authenticate } from "@/src/features/ai/connections";
import { recordCall } from "@/src/features/ai/activity";
import { readTools, storeReads, uploadTools, type Action } from "@/src/features/ai/permissions";
import { readStoreTool } from "@/src/features/ai/store";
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
    const image = tool === "upload_image";
    if (!image && request.headers.get("content-type")?.split(";")[0] !== "application/json") {
      throw new AppError("Use application/json.", 415, "JSON_REQUIRED");
    }
    const input = image ? { projectId: new URL(request.url).searchParams.get("projectId") } : await readBoundedJson(request, 64 * 1024);
    const headers = { "Cache-Control": "private, no-store" };
    if (tool === "get_connection") {
      z.strictObject({}).parse(input);
      const { mode, projectId, scopes, expiresAt } = grant;
      return Response.json({ mode, projectId, scopes, expiresAt }, { headers });
    }
    if (uploadTools.includes(tool)) {
      const approval = request.headers.get("x-seekerhub-approval");
      const upload = image ? request : new Request(request.url, {
        method: "POST", body: JSON.stringify(input),
        headers: approval ? { "x-seekerhub-approval": approval } : {},
      });
      const response = await aiUpload(tool, upload, grant);
      if (grant.mode !== "ASK") await recordCall(grant, tool, input, response.ok);
      return response;
    }
    const read = readTools.includes(tool);
    const result = storeReads.includes(tool) ? await readStoreTool(tool, input, grant)
      : read ? await readTool(tool, input, grant)
      : tool === "get_action" ? await getAction(input, grant)
      : await propose(tool as Action, input, grant, request);
    if (read) await recordCall(grant, tool, input, true, true);
    return Response.json(result, { headers });
  } catch (error) {
    return apiError(error);
  }
}
