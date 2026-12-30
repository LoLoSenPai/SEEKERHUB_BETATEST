import { AppError } from "@/src/lib/errors";

// Bound both the actual stream (including chunked requests) and the wait for EOF.
export async function readBoundedJson(request: Request | Response, maxBytes: number): Promise<unknown> {
  const length = request.headers.get("content-length");
  const tooLarge = new AppError("Request too large. Please shorten it.", 413);
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) throw tooLarge;

  const reader = request.body?.getReader();
  const invalid = new AppError("Invalid JSON request.");
  if (!reader) throw invalid;
  const bytes = new Uint8Array(maxBytes);
  let size = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => undefined);
  }, 5000);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (timedOut) throw new AppError("Request timed out. Please try again.", 408);
      if (done) break;
      if (size + value.byteLength > maxBytes) throw tooLarge;
      bytes.set(value, size);
      size += value.byteLength;
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
    return JSON.parse(text);
  } catch (error) {
    throw error instanceof AppError ? error : invalid;
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => undefined);
  }
}
