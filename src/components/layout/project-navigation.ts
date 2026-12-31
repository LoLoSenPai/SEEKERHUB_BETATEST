export function projectNavigation(slug: string, pathname: string, selectedId?: string, storeOnly = false) {
  const base = `/builder/apps/${encodeURIComponent(slug)}`;
  // A cached layout may still say Store-only just after the first upload.
  if (storeOnly && !selectedId && [base, base + "/profile", base + "/releases/new"].includes(pathname)) {
    const uploading = pathname === base + "/releases/new";
    return {
      base,
      current: uploading ? "upload" : pathname === base ? "store" : "profile",
      tabs: [
        { id: "store", label: "Store feedback", href: base },
        { id: "profile", label: "App profile", href: base + "/profile" },
        ...(uploading ? [{ id: "upload", label: "Add beta", href: pathname }] : []),
      ],
    };
  }
  const version = selectedId ? encodeURIComponent(selectedId) : "";
  const context = version ? `?releaseId=${version}` : "";
  const feedback = `/builder/feedback?app=${encodeURIComponent(slug)}`;
  const current = pathname === "/builder/feedback" ? "feedback"
    : pathname === `${base}/invites` ? "invites"
    : pathname === `${base}/groups` ? "groups"
    : pathname === `${base}/profile` ? "profile" : "builds";
  return {
    base,
    current,
    tabs: [
      { id: "builds", label: "Builds", href: version ? `${base}/releases/${version}` : base },
      { id: "invites", label: "Invite links", href: `${base}/invites${context}` },
      { id: "groups", label: "Testers", href: `${base}/groups${context}` },
      { id: "feedback", label: "Feedback", href: version ? `${feedback}&release=${version}` : feedback },
      { id: "profile", label: "App profile", href: `${base}/profile${context}` },
    ],
  };
}
