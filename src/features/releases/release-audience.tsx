import { Globe, Link2, LockKeyhole } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Select } from "@/src/components/ui/select";
import { ListingFields } from "@/src/features/betas/listing-fields";
import { AudienceFields } from "./access-policy-fields";
import { InviteExplanation, requirements } from "./release-preview";
import {
  audienceFromPolicy, betaAudiences, existingTesters, localExpiry,
  type AppWideCounts, type Audience, type Distribution, type Group, type LinkSettings, type PreviousRelease,
} from "./release-wizard";
import styles from "./release-audience.module.css";

export function ExistingTesters({ count, grouped }: { count: number; grouped: boolean }) {
  return <p aria-live="polite" className="text-sm leading-6">
    <strong>{count} existing app-wide {count === 1 ? "tester" : "testers"}{grouped ? " in the selected group" : ""}.</strong>
    {" "}Wallet and SGT requirements still apply. No new link or group membership. Existing open links can still accept testers.
  </p>;
}

const modes = [
  { id: "PRIVATE", label: "Private", icon: LockKeyhole, hint: "Invites or a private wallet list." },
  { id: "UNLISTED", label: "Unlisted", icon: Link2, hint: "A shareable link. Not shown in Explore." },
  { id: "PUBLIC", label: "Public", icon: Globe, hint: "Listed in Explore after admin approval." },
] as const;

type LinkProps = { link: LinkSettings; onLink: (value: LinkSettings) => void };

function PlaceFields({ link, onLink, beta = false }: LinkProps & { beta?: boolean }) {
  return <>
    <div className="grid gap-4 xl:grid-cols-2">
      <div className="grid min-w-0 gap-2">
        <Label htmlFor="invite-limit">Tester places (optional)</Label>
        <Input id="invite-limit" name="inviteMaxUses" inputMode="numeric" placeholder="Unlimited" value={link.limit}
          aria-describedby="place-help" onChange={event => onLink({ ...link, limit: event.target.value })} />
      </div>
      <div className="grid min-w-0 gap-2">
        <Label htmlFor="invite-expiry">{beta ? "Enrollment ends" : "Link expires"} (optional)</Label>
        <Input id="invite-expiry" name="inviteExpiresAt" type="datetime-local" className="min-w-0 px-2"
          aria-describedby="place-help" value={localExpiry(link.expiry)} onChange={event => onLink({ ...link, expiry: event.target.value })} />
      </div>
    </div>
    <p id="place-help" className="text-xs leading-5 text-muted-foreground">
      {beta ? "Choose 1 to 10,000 places or leave blank for unlimited enrollment." : "Only eligible claims use a place. Guests count by browser, not by person."} Times are local to you.
    </p>
  </>;
}

type DistributionProps = { distribution: Distribution; onDistribution: (value: Distribution) => void };

function BetaFields({ distribution, onDistribution }: DistributionProps) {
  const { mode, audience, link } = distribution;
  const update = (patch: Partial<Distribution>) => onDistribution({ ...distribution, ...patch });
  return <section aria-label="Beta details" className="min-w-0 space-y-4">
    <p role="status" className="rounded-2xl border border-brand/25 bg-brand/5 p-4 text-sm leading-6">
      {mode === "PUBLIC"
        ? "A verified APK signer and admin review are required. Once approved, anyone can find this beta in Explore."
        : "Anyone with the link can share it. This beta will not appear in Explore."}
      {" "}Eligible testers can join this release without an invitation.
    </p>
    <ListingFields mode={mode} details={distribution} onChange={update} />
    <div className="grid gap-2 border-t border-border pt-5">
      <Label htmlFor="beta-audience">Who can join?</Label>
      <Select id="beta-audience" name="betaAudience" value={audience} aria-describedby="beta-requirement"
        onChange={event => update({ audience: event.target.value as Distribution["audience"] })}>
        {Object.entries(betaAudiences).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </Select>
      <p id="beta-requirement" className="text-xs leading-5 text-muted-foreground">
        {audience === "android" ? "No wallet needed." : audience === "wallet" ? "Testers must link a Solana wallet."
          : "Testers must link a wallet holding a verified Seeker Genesis Token."}
      </p>
    </div>
    <PlaceFields beta link={link} onLink={value => update({ link: value })} />
  </section>;
}

type PrivateProps = LinkProps & {
  previous: PreviousRelease | null;
  counts: AppWideCounts;
  groups: Group[];
  audience: Audience | null;
  onAudience: (value: Audience) => void;
};

export function ReleaseAudience({ distribution, onDistribution, ...privateProps }: PrivateProps & Partial<DistributionProps>) {
  if (!distribution || !onDistribution) return <PrivateAudience {...privateProps} />;
  return <div className="space-y-6">
    <fieldset className={styles.distribution}>
      <legend className="mb-3 font-semibold">How will testers find this release?</legend>
      <div className={styles.options}>
        {modes.map(({ id, label, icon: Icon, hint }) => <label key={id} className={styles.option}>
          <input type="radio" name="distribution" value={id} checked={distribution.mode === id}
            onChange={() => onDistribution({ ...distribution, mode: id })} aria-describedby={`mode-${id}`} aria-label={label} />
          <Icon className="size-5 text-brand" aria-hidden="true" />
          <strong>{label}</strong>
          <span id={`mode-${id}`} className="text-xs leading-5 text-muted-foreground">{hint}</span>
        </label>)}
      </div>
    </fieldset>
    {distribution.mode === "PRIVATE" ? <PrivateAudience {...privateProps} />
      : <BetaFields distribution={distribution} onDistribution={onDistribution} />}
  </div>;
}

function PrivateAudience({ previous, counts, groups, audience, onAudience, link, onLink }: PrivateProps) {
  const last = previous?.policy;
  return <div className="space-y-6">
    {previous ? <div className="space-y-3 rounded-2xl border border-brand/25 bg-brand/5 p-4 text-sm">
      <h3 className="font-semibold [overflow-wrap:anywhere]">Last published: v{previous.version}</h3>
      <p className="leading-6 [overflow-wrap:anywhere]">{last ? requirements(last, groups).join(" + ") : "No saved audience rules available."}</p>
      {last && <p className="leading-5 text-muted-foreground">Reuse the access rules only. Tester claims, links, place limits and expiry dates are not copied.</p>}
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
            <option value="project">New app-wide link: eligible versions only</option>
            <option value="existing">Use app-wide access without creating a link</option>
          </Select>
        </div>
        {link.scope === "existing" ? <ExistingTesters count={existingTesters(counts, audience.groupId)} grouped={Boolean(audience.groupId)} />
          : <PlaceFields link={link} onLink={onLink} />}
      </section> : <p className="rounded-2xl bg-muted/60 p-4 text-sm">Share the release link after publication. Only eligible wallets can open it. No invite is needed.</p>}
    </> : null}
  </div>;
}
