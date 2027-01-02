import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import next from "next";
import bs58 from "bs58";

const origin = new URL(process.env.PLAYWRIGHT_BASE_URL);
const db = new URL(process.env.DATABASE_URL);
if (process.env.REVIEW_STORE_IMPORT !== "true" || process.env.RUN_INTEGRATION_TESTS !== "true" ||
    db.hostname !== "127.0.0.1" || !/^\/seekerhub_[a-z0-9_]+_test$/.test(db.pathname) ||
    origin.hostname !== "127.0.0.1" || !origin.port || process.env.SEEKERHUB_VERIFICATION_SECRET) {
  throw new Error("Run only with the isolated review environment.");
}
const secret = randomBytes(32).toString("hex");
process.env.SEEKERHUB_VERIFICATION_SECRET = secret;
process.env.STORE_IMPORT_ENABLED = "true";
process.env.DAPPORT_BRIDGE_ENABLED = "true";
const pkg = "test.pilot.app" + randomBytes(6).toString("hex");
const projects = ["DegenMerge", "Seeker Quiet", "Orchid Run", "Prelaunch Fixture"].map((name, i) => ({
  name, packageName: pkg + i, appMint: bs58.encode(randomBytes(32)), description: "Synthetic " + name + " test listing.",
}));
const paired = process.env.REVIEW_STORE_PAIR === "true";
if (paired) {
  projects.push({
    name: "Hub Install Fixture", packageName: "com.lololabs.hubfixture",
    appMint: "6ScDRj49NramqEAzXyEWg1h2rPBMthEUgbeNkpFEDEDu", description: "Synthetic cross-site fixture.",
  });
}
const listingMint = bs58.encode(randomBytes(32));
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return realFetch(request);
  if (url.origin === "https://dapport.app" && url.pathname === "/api/v1/integrations/seekerhub/listing" &&
      request.method === "GET" && !request.headers.has("authorization") && !request.headers.has("cookie")) {
    if (paired) {
      return realFetch("http://127.0.0.1:3183" + url.pathname + url.search, {
        redirect: "error", signal: request.signal, cache: "no-store",
      });
    }
    const { appMint, packageName } = projects[2];
    if (url.searchParams.size !== 2 || url.searchParams.get("appMint") !== appMint ||
        url.searchParams.get("packageName") !== packageName) return Response.json({}, { status: 404 });
    return Response.json({ appMint, packageName, slug: "orchid-run" });
  }
  if (url.origin !== "https://dapport.app" || request.method !== "POST" ||
      request.headers.get("authorization") !== "Bearer " + secret) throw new Error("Unexpected external request");
  const { wallet, appMint, requestId } = await request.json();
  const common = { protocol: 1, wallet, requestId };
  if (url.pathname === "/api/v1/integrations/seekerhub/discover") {
    return Response.json({ ...common, partial: false, apps: projects.filter(p => !appMint || p.appMint === appMint) });
  }
  const item = projects.find(p => p.appMint === appMint);
  if (!item || url.pathname !== "/api/v1/integrations/seekerhub/verify") throw new Error("Unexpected test request");
  const verified = paired || projects.indexOf(item) >= 2;
  return Response.json({
    ...common, appMint, listingMint, authority: "metadata_update_authority", packageName: item.packageName,
    // The first two standalone fixtures exercise legacy review decisions only.
    ...(verified ? { verifiedListing: true, listing: {
      description: "Play the latest version of " + item.name + ".", icon: "https://r2.solanaappstore.com/icon.png",
      banner: "https://r2.solanaappstore.com/banner.png", screenshots: ["https://r2.solanaappstore.com/landscape.png"],
    } } : {}),
    ...(verified ? { listingName: item.name } : {}),
    checkedAt: new Date().toISOString(), versionName: item === projects[0] ? "1.1.0" : "1.3.1",
    versionCode: item === projects[0] ? 2 : 14, apkSha256: "a".repeat(64), certificateSha256: "b".repeat(64),
  });
};
const server = next({ dev: false, hostname: origin.hostname, port: Number(origin.port) });
await server.prepare();
// Playwright reuses its API connection across several seconds of UI interactions.
createServer({ keepAliveTimeout: 60_000 }, server.getRequestHandler()).listen(Number(origin.port), origin.hostname);
