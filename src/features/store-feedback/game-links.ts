import type { LiveThread } from "./live-types";

export const platforms = { unity: "Unity C#", android: "Android Kotlin", web: "Web" };
export const feedbackTypes = {
  GENERAL: "General", BUG: "Bug", IDEA: "Idea", INSTALLATION: "Installation",
} satisfies Record<LiveThread["type"], string>;

export type Platform = keyof typeof platforms;
export type GameFeedbackType = keyof typeof feedbackTypes;
export type GameEntry = { version?: string; type?: GameFeedbackType };

// Hints from an untrusted link, never evidence of the installed or Store build.
export function gameEntry({ version, type }: Record<string, string | string[] | undefined>): GameEntry | undefined {
  const entry: GameEntry = {};
  if (typeof version === "string" && version.length <= 80 && /^[\p{L}\p{M}\p{N} ._+()#-]+$/u.test(version) &&
      /^[\p{L}\p{N}]/u.test(version.trim())) entry.version = version.trim();
  if (typeof type === "string" && Object.hasOwn(feedbackTypes, type)) entry.type = type as GameFeedbackType;
  return entry.type || entry.version ? entry : undefined;
}

export function feedbackPath(id: string, entry?: GameEntry) {
  const query = new URLSearchParams();
  if (entry?.version) query.set("version", entry.version);
  if (entry?.type) query.set("type", entry.type);
  return "/live/" + encodeURIComponent(id) + (query.size ? "?" + query : "");
}

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function gameLink(appUrl: string, liveId: string) {
  if (!uuid.test(liveId) || !URL.canParse(appUrl)) return null;
  const base = new URL(appUrl);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (base.protocol !== "https:" && !(local && base.protocol === "http:")) return null;
  // Only a plain host and the stable public ID may enter source code literals.
  if (base.username || base.password || !/^[a-z0-9.:[\]-]+$/i.test(base.hostname)) return null;
  base.protocol = "https:";
  return { url: base.origin + "/live/" + liveId, local };
}

export function gameSnippet(url: string, platform: Platform, type: GameFeedbackType = "GENERAL") {
  switch (platform) {
    case "unity":
      return `public void OpenFeedback()
{
    const string page = "${url}";
    string version = UnityEngine.Application.version;
    string query = string.IsNullOrWhiteSpace(version) || version.Length > 80
        ? "?"
        : "?version=" + System.Uri.EscapeDataString(version) + "&";
    UnityEngine.Application.OpenURL(page + query + "type=${type}");
}`;
    case "android":
      return `@Suppress("DEPRECATION")
fun openFeedback() {
    val page = android.net.Uri.parse(
        "${url}"
    ).buildUpon()
    val version = packageManager.getPackageInfo(packageName, 0).versionName
    if (!version.isNullOrBlank() && version.length <= 80) {
        page.appendQueryParameter("version", version)
    }
    page.appendQueryParameter("type", "${type}")
    val intent = android.content.Intent(android.content.Intent.ACTION_VIEW, page.build())
    try {
        startActivity(intent)
    } catch (_: android.content.ActivityNotFoundException) {
        android.widget.Toast.makeText(this, "No browser available", android.widget.Toast.LENGTH_SHORT).show()
    }
}`;
    case "web":
      return `function openFeedback(version) {
  const page = new URL("${url}");
  if (typeof version === "string" && version.trim() && version.length <= 80) {
    page.searchParams.set("version", version);
  }
  page.searchParams.set("type", "${type}");
  window.open(page.href, "_blank", "noopener,noreferrer");
}`;
  }
}
