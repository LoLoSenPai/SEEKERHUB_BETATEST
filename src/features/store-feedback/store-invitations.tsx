import { useState } from "react";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { CopyText } from "./game-links-panel";
import type { StoreSummary } from "./summaries";

type Props = {
  invites: StoreSummary["invites"];
  origin: string | null;
  disabled: boolean;
  token: string;
  onCreate: (label: string) => void;
  onRevoke: (id: string) => void;
  onDismiss: () => void;
};

function InviteForm({ disabled, onCreate }: Pick<Props, "disabled" | "onCreate">) {
  const [label, setLabel] = useState("");
  const note = label.trim();
  const valid = note.length > 0 && note.length <= 60;
  return <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
    event.preventDefault();
    if (valid && !disabled) onCreate(note);
  }}>
    <label className="grid min-w-0 flex-[1_1_15rem] gap-1 font-medium">
      Invitation label
      <Input required maxLength={60} autoComplete="off" disabled={disabled} value={label}
        placeholder="e.g. Playtest" className="h-10 text-base sm:text-sm"
        onChange={event => setLabel(event.target.value)} />
    </label>
    <Button size="sm" type="submit" className="grow sm:grow-0" disabled={!valid || disabled}>Create invitation</Button>
  </form>;
}

export function StoreInvitations({ invites = [], origin, disabled, token, onCreate, onRevoke, onDismiss }: Props) {
  const [revoking, setRevoking] = useState<string>();
  const inviteUrl = token && origin ? origin + "/live/invite/" + encodeURIComponent(token) : null;
  return <section aria-label="Private invitations" className="min-w-0 space-y-2 rounded-xl border border-border bg-card p-3 sm:px-4">
    {inviteUrl ? <div className="min-w-0 space-y-3 rounded-xl bg-brand-soft p-3">
      <p role="status" className="font-semibold">Copy this invitation link now. It won’t be shown again.</p>
      <code className="block select-all break-all text-xs leading-5">{inviteUrl}</code>
      <div className="flex flex-wrap gap-2">
        <CopyText value={inviteUrl} label="Copy invitation link" />
        <Button type="button" size="sm" variant="outline" onClick={onDismiss}>Done</Button>
      </div>
    </div> : origin ? <>
      <InviteForm disabled={disabled || !!revoking} onCreate={onCreate} />
      <p className="text-xs leading-5 text-muted-foreground">
        Only you see the label (1 to 60 characters). One account can accept within 7 days. Access lasts until revoked.
      </p>
    </> :
      <p role="alert" className="text-danger">Configure a valid HTTPS site address to create invitations.</p>}
    {invites.length > 0 && <ul className="max-h-52 divide-y divide-border overflow-y-auto overscroll-contain border-t border-border">
      {invites.map(invite => <li key={invite.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <div className="min-w-0">
          <strong dir="auto" className="[overflow-wrap:anywhere]">{invite.label}</strong>
          <p className="text-xs leading-5 text-muted-foreground">{invite.claimedAt ? "Accepted · Active" : <>
            Accept by <time dateTime={invite.expiresAt}>{invite.expiresAt.slice(0, 16).replace("T", " ")} UTC</time>
          </>}</p>
        </div>
        {revoking === invite.id ? <div className="flex w-full flex-wrap gap-2">
          <p className="w-full">Revoke this invitation? The link will stop working and the tester won’t be able to send new feedback. Existing conversations stay available.</p>
          <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => setRevoking(undefined)}>Cancel</Button>
          <Button type="button" size="sm" variant="danger" disabled={disabled}
            onClick={() => { setRevoking(undefined); onRevoke(invite.id); }}>Confirm revoke</Button>
        </div> : <Button type="button" size="sm" variant="outline" disabled={disabled || !!inviteUrl}
          onClick={() => setRevoking(invite.id)}>Revoke</Button>}
      </li>)}
    </ul>}
  </section>;
}
