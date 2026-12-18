"use client";

import type { FeedbackReport } from "@prisma/client";
import { Bug, Check, ChevronDown, Download, Lightbulb, MessageSquare, Search, UserRound, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { sentimentLabels, severityLabels, statusLabels, typeLabels } from "./feedback";
import { BuilderReplyForm } from "./report-actions";
import styles from "./feedback-inbox.module.css";

type Report = Pick<FeedbackReport,
  "id" | "type" | "title" | "description" | "severity" | "sentiment" | "status" | "createdAt" |
  "updatedAt" | "builderReply" | "targetVersion" | "repliedAt"
> & { release: { id: string; versionName: string; project: { slug: string; name: string } } };

const icons = { BUG: Bug, GENERAL: MessageSquare, IDEA: Lightbulb, INSTALLATION: Download };
const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

export function InboxPicker({ app, release, label, title, children }: {
  app?: string; release?: string; label: string; title: string; children: ReactNode;
}) {
  const router = useRouter();
  const byVersion = release !== undefined;
  return <div className={byVersion ? styles.version : styles.picker}>
    <span aria-hidden="true">{title}</span><ChevronDown aria-hidden="true" />
    <select aria-label={label} value={byVersion ? release : app ?? ""} onChange={event => {
      const params = new URLSearchParams();
      const slug = byVersion ? app : event.target.value;
      if (slug) params.set("app", slug);
      if (byVersion && event.target.value) params.set("release", event.target.value);
      router.push("/builder/feedback" + (params.size ? "?" + params : ""));
    }}>{children}</select>
  </div>;
}

function Status({ status }: { status: Report["status"] }) {
  return <span className={styles.status} data-status={status}>
    {status === "FIXED" ? <Check aria-hidden="true" size={16} strokeWidth={3} /> : <i aria-hidden="true" />}
    {statusLabels[status]}
  </span>;
}

function Detail({ report, showApp }: { report: Report; showApp: boolean }) {
  const { release, type, status, severity, sentiment, targetVersion, builderReply } = report;
  const Icon = icons[type];
  return <article id={report.id} aria-labelledby={report.id + "-title"}>
    <div className={styles.meta}>
      <strong><Icon aria-hidden="true" />{typeLabels[type]}</strong>
      <span aria-hidden="true">/</span>
      <Link href={`/builder/apps/${release.project.slug}/releases/${release.id}`}>
        {showApp && release.project.name + " · "}{/^\d/.test(release.versionName) && "v"}{release.versionName}
      </Link>
      <Status status={status} />
    </div>
    <h2 id={report.id + "-title"}>{report.title}</h2>
    <div className={styles.byline}>
      <strong><UserRound aria-hidden="true" />Tester</strong>
      <time dateTime={report.createdAt.toISOString()}>{date.format(report.createdAt)}</time>
      {severity !== "NONE" && <span>Severity: {severityLabels[severity]}</span>}
      {sentiment && <span>Feeling: {sentimentLabels[sentiment]}</span>}
    </div>
    <p className={styles.description}>{report.description}</p>
    {(builderReply || targetVersion) && <section className={styles.reply}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {builderReply && <h3 className="font-bold">Builder reply</h3>}
        {report.repliedAt && <time dateTime={report.repliedAt.toISOString()}>{date.format(report.repliedAt)}</time>}
        {targetVersion && <span>Version: {targetVersion}</span>}
      </div>
      {builderReply && <p className="mt-1 whitespace-pre-wrap">{builderReply}</p>}
    </section>}
    <BuilderReplyForm id={report.id} status={status} targetVersion={targetVersion} builderReply={builderReply}
      updatedAt={report.updatedAt.toISOString()} versionList={"versions-" + release.project.slug} />
  </article>;
}

export function FeedbackInbox({ reports, showApp, latestHref, olderHref, children }: {
  reports: Report[]; showApp: boolean; latestHref?: string; olderHref?: string; children: ReactNode;
}) {
  const [selected, setSelected] = useState(reports[0].id);
  const [edited, setEdited] = useState(() => new Set<string>());
  const [search, setSearch] = useState<string | null>(null);
  const detail = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const query = search?.trim().toLowerCase();
  const filtered = query ? reports.filter(report => [
    report.title, report.description, report.release.versionName, report.release.project.name,
    typeLabels[report.type], statusLabels[report.status], report.builderReply,
  ].some(text => text?.toLowerCase().includes(query))) : reports;
  const active = filtered.find(report => report.id === selected) ?? filtered[0];

  return <div className={styles.inbox}>
    <div className={styles.split}>
      <section aria-label="Feedback list" className={styles.master}>
        <div className={styles.tools}>
          {children}
          <button type="button" ref={toggle} aria-label="Search this page" aria-expanded={search !== null}
            onClick={() => setSearch(search === null ? "" : null)}>
            {search === null ? <Search aria-hidden="true" /> : <X aria-hidden="true" />}
          </button>
        </div>
        {search !== null && <input className={styles.search} type="search" aria-label="Search feedback on this page"
          placeholder="Search this page" value={search} onChange={event => setSearch(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Escape") {
              setSearch(null);
              toggle.current?.focus();
            }
          }} />}
        <ul className={styles.list}>
          {filtered.map(report => {
            const Icon = icons[report.type];
            const { project, versionName } = report.release;
            return <li key={report.id}>
              <button type="button" aria-current={report === active ? "true" : undefined} aria-controls="report-detail"
                onClick={event => {
                  setSelected(report.id);
                  const panel = detail.current;
                  if (!panel) return;
                  panel.focus({ preventScroll: true });
                  if (panel.getBoundingClientRect().top < 0 || panel.getBoundingClientRect().top > event.currentTarget.getBoundingClientRect().top) {
                    panel.scrollIntoView({ block: "start", behavior: "instant" });
                  }
                }}>
                <Icon aria-hidden="true" /><span className="sr-only">{typeLabels[report.type]}: </span>
                <span className="min-w-0">
                  <strong>{report.title}</strong>
                  <span className={styles.summary}>
                    <span>{showApp && project.name + " · "}{/^\d/.test(versionName) && "v"}{versionName}</span>
                    <Status status={report.status} />
                  </span>
                </span>
              </button>
            </li>;
          })}
        </ul>
        {!active && <p role="status" className="py-4">No matching reports on this page.</p>}
        {(latestHref || olderHref) && <nav aria-label="Feedback pages" className={styles.pages}>
          {latestHref && <Link href={latestHref}>Latest feedback</Link>}
          {olderHref && <Link href={olderHref}>Older feedback</Link>}
        </nav>}
      </section>
      <div id="report-detail" className={styles.detail} ref={detail} tabIndex={-1}
        role="region" aria-labelledby={active ? active.id + "-title" : undefined}
        onChange={() => {
          if (active && !edited.has(active.id)) setEdited(previous => new Set(previous).add(active.id));
        }}>
        {/* Keep edited forms mounted across selection and search changes. */}
        {reports.map(report => edited.has(report.id) || active === report ? (
          <div key={report.id} hidden={active !== report}>
            <Detail report={report} showApp={showApp} />
          </div>
        ) : null)}
      </div>
    </div>
  </div>;
}
