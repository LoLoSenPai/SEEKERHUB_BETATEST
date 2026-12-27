"use client";

import { useActionState } from "react";
import { PendingSubmitButton } from "@/src/components/ui/pending-submit-button";
import { allowGroupInviteAction } from "./actions";

type RevokedMember = { id: string; email: string; projectActive: boolean };

export function RevokedMembers({ groupName, members }: { groupName: string; members: RevokedMember[] }) {
  const [state, action, pending] = useActionState(allowGroupInviteAction, null);

  if (!members.length && !state) return null;
  return (
    <div className="mt-4 grid gap-3 border-t border-border pt-4 text-sm">
      {state && !pending && ("error" in state ? (
        <p role="alert">{state.error}</p>
      ) : (
        <p role="status" className="break-words">
          Send {state.email} a new invitation to {groupName}. They have not rejoined yet.
        </p>
      ))}
      {members.length > 0 && (
        <>
          <div className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">Revoked testers</div>
          <p className="text-muted-foreground">
            This does not restore access. The tester must pass the usual checks and a place must be available. Used places stay occupied.
          </p>
        </>
      )}
      {members.map((member) => (
        <div key={member.id} className="grid gap-2 rounded-xl bg-muted/60 px-3 py-3">
          <span className="min-w-0 break-all font-medium">{member.email}</span>
          {member.projectActive ? (
            <form action={action} className="flex flex-wrap items-center justify-between gap-3">
              <input type="hidden" name="membershipId" value={member.id} />
              <label className="flex cursor-pointer items-start gap-2">
                <input type="checkbox" className="mt-1 shrink-0" name="confirmGroupInvite" value="allow" required />
                <span className="break-words">Allow a new invitation to {groupName} only.</span>
              </label>
              <PendingSubmitButton variant="secondary" size="sm" disabled={pending} idleLabel="Allow new invite" pendingLabel="Allowing..." />
            </form>
          ) : (
            <p className="text-muted-foreground">
              Group blocked. <a className="underline" href="#project-access">Reactivate project access</a> first.
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
