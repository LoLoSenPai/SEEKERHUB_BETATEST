export async function storeRequest<T>(input: Record<string, unknown>): Promise<T> {
  const response = await fetch("/api/builder/store-import", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
    redirect: "error", cache: "no-store",
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new Error(result?.code === "VALIDATION_ERROR" ? "Check the App NFT address and try again." :
      result?.error || "No confirmation received. Check My apps before trying again.");
  }
  return result;
}
