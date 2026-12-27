import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Select } from "@/src/components/ui/select";
import { AudienceFields } from "./access-policy-fields";
import { InviteExplanation, requirements } from "./release-preview";
import { audienceFromPolicy, existingTesters, localExpiry, type AppWideCounts, type Audience, type Group, type LinkSettings, type PreviousRelease } from "./release-wizard";

export function ExistingTesters({ count, grouped }: { count: number; grouped: boolean }) {
  return <p aria-live="polite" className="text-sm leading-6">
    <strong>{count} existing app-wide {count === 1 ? "tester" : "testers"}{grouped ? " in the selected group" : ""}.</strong>
    {" "}Wallet and SGT requirements still apply. No new link or group membership. Existing open links can still accept testers.
  </p>;
}

export function ReleaseAudience({ previous, counts, groups, audience, onAudience, link, onLink }: {
  previous: PreviousRelease | null;
  counts: AppWideCounts;
  groups: Group[];
  audience: Audience | null;
  onAudience: (value: Audience) => void;
  link: LinkSettings;
  onLink: (value: LinkSettings) => void;
}) {
  const last = previous?.policy;
  return <div className="space-y-6">
    {previous ? <div className="space-y-3 rounded-2xl border border-brand/25 bg-brand/5 p-4 text-sm">
      <h3 className="font-semibold [overflow-wrap:anywhere]">Last published: v{previous.version}</h3>
      <p className="leading-6 [overflow-wrap:anywhere]">{last ? requirements(last, groups).join(" + ") : "No saved audience rules available."}</p>
      <p className="leading-5 text-muted-foreground">Reuse the access rules only. Tester claims, links, place limits and expiry dates are not copied.</p>
      <div className="flex flex-wrap gap-2">
        {last ? <Button type="button" variant="outline" onClick={() => onAudience(audienceFromPolicy(last))}>Reuse last audience</Button> : null}
        {!audience ? <Button type="button" variant="secondary" onClick={() => onAudience(audienceFromPolicy())}>Choose a new audience</Button> : null}
      </div>
    </div> : null}
    {audience ? <>
      <AudienceFields groups={groups} value={audience} onChange={onAudience} guided />
      {audience.groupId && !groups.some(group => group.id === audience.groupId) ?
        <p role="alert" className="text-sm text-danger">The saved group is unavailable. Choose a group or a new audience.</p> : null}
      {audience.requireInvite ? <section className="space-y-4 border-t border-border pt-5">
        <h3 className="font-semibold">Invitations</h3>
        {previous && <InviteExplanation />}
        <div className="grid gap-2">
          <Label htmlFor="invite-scope">What does this link unlock?</Label>
          <Select id="invite-scope" name="inviteScope" value={link.scope}
            onChange={event => onLink({ ...link, scope: event.target.value as LinkSettings["scope"] })}>
            <option value="release">{audience.allowPrevious ? "New link: this version and eligible older builds" : "New link: this version only"}</option>
            <option value="project">New link: current and future eligible versions</option>
            <option value="existing">Use app-wide access without creating a link</option>
          </Select>
        </div>
        {link.scope === "existing" ? <ExistingTesters count={existingTesters(counts, audience.groupId)} grouped={Boolean(audience.groupId)} /> : <>
        <div className="grid gap-4 xl:grid-cols-2">
          <div className="grid min-w-0 gap-2">
            <Label htmlFor="invite-limit">Tester places (optional)</Label>
            <Input id="invite-limit" name="inviteMaxUses" inputMode="numeric" placeholder="Unlimited" value={link.limit}
              onChange={event => onLink({ ...link, limit: event.target.value })} />
          </div>
          <div className="grid min-w-0 gap-2">
            <Label htmlFor="invite-expiry">Link expires (optional)</Label>
            <Input id="invite-expiry" name="inviteExpiresAt" type="datetime-local" className="min-w-0 px-2"
              value={localExpiry(link.expiry)} onChange={event => onLink({ ...link, expiry: event.target.value })} />
          </div>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">Only eligible claims use a place. Guests count by browser, not by person. Times are local to you.</p>
        </>}
      </section> : <p className="rounded-2xl bg-muted/60 p-4 text-sm">Share the release link after publication. Only eligible wallets can open it. No invite is needed.</p>}
    </> : null}
  </div>;
}
