"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { Plus } from "lucide-react";
import { LinkProgress } from "./link-progress";
import { projectNavigation } from "./project-navigation";
import styles from "./project-header.module.css";

export function BuilderJourney({ projectSlug, latestId, storeOnly, children }: {
  projectSlug: string;
  latestId?: string;
  storeOnly: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const params = useParams<{ releaseId?: string }>();
  const query = useSearchParams();
  const base = `/builder/apps/${encodeURIComponent(projectSlug)}`;
  const requested = query.get(pathname === "/builder/feedback" ? "release" : "releaseId");
  // The shared layout can predate an upload. Follow the open build, not a cached set of IDs.
  const selected = pathname === base ? latestId : params.releaseId || requested || undefined;
  const { current, tabs } = projectNavigation(projectSlug, pathname, selected, storeOnly);

  // The old project screen linked directly to these two sections.
  useEffect(() => {
    if (pathname !== base) return;
    const hash = window.location.hash;
    if (hash === "#images" || hash === "#settings") router.replace(`${base}/profile${hash}`);
  }, [base, pathname, router]);

  return <>
    <header className={styles.hero}>
      <div className={styles.content}>
        {children}
        {current !== "store" && pathname !== `${base}/releases/new` &&
          <Link className={styles.upload} href={`${base}/releases/new${selected ? `?releaseId=${encodeURIComponent(selected)}` : ""}`}>
            <Plus aria-hidden="true" size={18} />{storeOnly && !selected ? "Add beta" : "Upload build"}<LinkProgress label="upload" />
          </Link>}
      </div>
    </header>
    <nav aria-label="Project navigation" className={styles.tabs}>
      {tabs.map(({ id, label, href }) => <Link key={id} href={href} aria-label={label} aria-current={current === id ? "page" : undefined}>
        {id === "invites" || id === "profile" ? <>
          <span className="min-[360px]:hidden">{id === "invites" ? "Invite" : "Profile"}</span>
          <span className="hidden min-[360px]:inline">{label}</span>
        </> : label}
        <LinkProgress label={label} />
      </Link>)}
    </nav>
  </>;
}
