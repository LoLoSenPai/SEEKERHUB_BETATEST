import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Select } from "@/src/components/ui/select";
import { AudienceFields } from "./access-policy-fields";
import { InviteExplanation, requirements } from "./release-preview";
import { audienceFromPolicy, type Audience, type Group, type LinkSettings, type PreviousRelease } from "./release-wizard";

export function ReleaseAudience({ previous, groups, audience, onAudience, link, onLink }: {
  previous: PreviousRelease | null;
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
      {audience.requireInvite ? <section className="space-y-4 border-t border-border pt-5">
        <h3 className="font-semibold">Invitations</h3>
        {previous && <InviteExplanation />}
        <div className="grid gap-2">
          <Label htmlFor="invite-scope">Share this version</Label>
          <Select id="invite-scope" name="inviteScope" value={link.scope}
            onChange={event => onLink({ ...link, scope: event.target.value as LinkSettings["scope"] })}>
            <option value="release">{audience.allowPrevious ? "New link: this version and eligible older builds" : "New link: this version only"}</option>
            <option value="project">New link: current and future eligible versions</option>
            {previous?.hasProjectPlaces && <option value="existing">Use app-wide access without creating a link</option>}
          </Select>
        </div>
        {link.scope === "existing" ? <p className="text-sm leading-6 text-muted-foreground">No new link. People with app-wide access still need to meet this version’s requirements. Existing open links can still accept new testers.</p> : <>
        <div className="grid gap-4 xl:grid-cols-2">
          <div className="grid min-w-0 gap-2">
            <Label htmlFor="invite-limit">Tester places (optional)</Label>
            <Input id="invite-limit" name="inviteMaxUses" inputMode="numeric" placeholder="Unlimited" value={link.limit}
              onChange={event => onLink({ ...link, limit: event.target.value })} />
          </div>
          <div className="grid min-w-0 gap-2">
            <Label htmlFor="invite-expiry">Link expires (optional)</Label>
            <Input id="invite-expiry" name="inviteExpiresAt" type="datetime-local" className="min-w-0 px-2"
              value={link.expiry} onChange={event => onLink({ ...link, expiry: event.target.value })} />
          </div>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">Only eligible claims use a place. Guests count by browser, not by person. Times are local to you.</p>
        </>}
      </section> : <p className="rounded-2xl bg-muted/60 p-4 text-sm">Share the release link after publication. Only eligible wallets can open it. No invite is needed.</p>}
    </> : null}
  </div>;
}
