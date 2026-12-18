import { Box, Check, Smartphone, Square } from "lucide-react";
import { Card } from "@/src/components/ui/card";
import { formatBytes } from "@/src/lib/utils";
import type { Group, LinkSettings, Policy } from "./release-wizard";

export function requirements(policy: Policy, groups: Group[]) {
  const group = groups.find(g => g.id === policy.testerGroupId);
  return [
    policy.requireInviteAcceptance ? "Accepted invitation" : "Tester dashboard without an invite",
    ...(policy.testerGroupId ? [`Group: ${group?.name ?? "Unavailable"}`] : []),
    ...(policy.walletAllowlist.length
      ? [`Linked wallet on the list (${policy.walletAllowlist.length})`]
      : policy.requireLinkedWallet ? ["Linked wallet"] : []),
    ...(policy.requireVerifiedSeeker ? ["Verified Seeker Genesis Token (SGT)"] : []),
  ];
}

function NotesPreview({ notes }: { notes: string }) {
  if (!notes.trim()) return <p className="text-muted-foreground">Your release notes will appear here.</p>;
  return <div className="max-h-56 space-y-2 overflow-auto text-sm leading-6">
    {notes.split(/^[ \t]*[-*] \[ \][ \t]+(.+)$/gm).map((part, index) => !part.trim() ? null : index % 2 ?
      <div key={index} className="flex items-start gap-2 rounded-xl border border-border p-3">
        <Square aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0">{part.trim()}</span>
      </div> : <p key={index} className="whitespace-pre-wrap">{part.trim()}</p>)}
  </div>;
}

export function ReleasePreview({ projectName, file, notes, groups, policy, link, review }: {
  projectName: string;
  file: File | null;
  notes: string;
  groups: Group[];
  policy: Policy | null;
  link: LinkSettings;
  review: boolean;
}) {
  return <aside aria-label="Tester preview" className="min-w-0 self-start lg:sticky lg:top-5 lg:col-start-2 lg:row-start-1 lg:row-span-2">
    <Card className="overflow-hidden rounded-3xl text-sm [overflow-wrap:anywhere]">
      <div className="bg-gradient-to-br from-brand/15 via-brand/5 to-card p-5">
        <div className="section-eyebrow flex items-center gap-2"><Smartphone className="size-4" aria-hidden="true" />Tester preview</div>
        <div className="mt-5 flex items-center gap-3">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground"><Box aria-hidden="true" /></span>
          <div className="min-w-0">
            <h3 className="text-lg font-semibold tracking-tight">{projectName}</h3>
            <p className="text-xs text-muted-foreground">{file ? `Android APK · ${formatBytes(file.size)}` : "Android APK"}</p>
          </div>
        </div>
      </div>
      <div className="space-y-5 px-5 pb-5">
        <div>
          <h4 className="mb-2 font-semibold">What to test</h4>
          <NotesPreview notes={notes} />
        </div>
        <div className="border-t border-border pt-4">
          <h4 className="font-semibold">Before download</h4>
          {policy ? <>
            <ul className="mt-2 space-y-2">
              {requirements(policy, groups).map(item => <li key={item} className="flex items-start gap-2">
                <Check className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden="true" />{item}
              </li>)}
            </ul>
            {policy.requireSolanaMobile ? <p className="mt-2 text-xs text-muted-foreground">Solana Mobile recommended, not required.</p> : null}
          </> : <p className="mt-1 text-muted-foreground">Choose the audience in step 3.</p>}
        </div>
        {policy && !review ? <div className="rounded-2xl bg-muted/60 p-3 text-xs leading-5">
          {policy.requireInviteAcceptance && link.scope === "existing" ? "Existing app-wide access · No new link" : policy.requireInviteAcceptance
            ? <>{link.scope === "project" ? "New project link" : "New version link"} · {link.limit ? `${link.limit} places` : "Unlimited places"} · {link.expiry ? `Expires ${link.expiry.replace("T", " ")}` : "No expiry"}</>
            : "No new invite link"}
          <p>{policy.allowPreviousReleases ? "Earlier eligible builds included" : "No additional access to older builds"}</p>
        </div> : null}
      </div>
    </Card>
  </aside>;
}

export function InviteExplanation() {
  return <p className="text-sm leading-6 text-muted-foreground">
    App-wide access carries over if testers still meet the rules. Access to just one older version does not.
    A new link limits only the places granted through that link.
  </p>;
}
