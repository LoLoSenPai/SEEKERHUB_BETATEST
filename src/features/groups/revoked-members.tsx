"use client";

import { useActionState } from "react";
import { AccessRow } from "./access-row";
import { allowGroupInviteAction } from "./actions";

type RevokedMember = { id: string; label: string; projectActive: boolean };

export function RevokedMembers({ groupName, members }: { groupName: string; members: RevokedMember[] }) {
  const [state, action, pending] = useActionState(allowGroupInviteAction, null);

  if (!members.length && !state) return null;
  return (
    <div className="mt-4 grid min-w-0 text-sm">
      {state && !pending && ("error" in state ? (
        <p role="alert">{state.error}</p>
      ) : (
        <p role="status" className="mb-3 rounded-lg bg-brand-soft p-3 [overflow-wrap:anywhere]">
          Send <bdi>{state.testerLabel}</bdi> a new invitation to <bdi>{groupName}</bdi>. They have not rejoined yet.
        </p>
      ))}
      {members.length > 0 && (
        <>
          <h4 className="font-semibold">Removed from this group ({members.length})</h4>
          <p className="mb-3 mt-1 text-muted-foreground">
            A new invite still requires an available place and the usual checks.
          </p>
        </>
      )}
      {members.map((member) => member.projectActive ? (
        <AccessRow key={member.id} action={action} label={member.label} disabled={pending}
          button="Allow new invite" pendingLabel="Allowing..."
          confirmation={{ name: "confirmGroupInvite", value: "allow",
            text: `Allow a new invitation to ${groupName} only. Previous invitations stay blocked.` }}>
          <input type="hidden" name="membershipId" value={member.id} />
        </AccessRow>
      ) : (
        <div key={member.id} className="border-t border-border py-3 [overflow-wrap:anywhere]">
          <bdi className="font-semibold">{member.label}</bdi>
          <p className="text-muted-foreground">
            <a className="underline underline-offset-4" href="#project-access">Unblock app access</a> first.
          </p>
        </div>
      ))}
    </div>
  );
}
