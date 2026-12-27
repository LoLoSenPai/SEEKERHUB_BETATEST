export function projectNavigation(slug: string, pathname: string, selectedId?: string) {
  const base = `/builder/apps/${encodeURIComponent(slug)}`;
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
