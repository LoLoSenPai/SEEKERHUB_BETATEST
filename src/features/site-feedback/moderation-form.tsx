"use client";

import { useActionState } from "react";
import { Button } from "@/src/components/ui/button";
import { moderateSiteFeedback } from "./actions";

export function ModerationForm({ id, resolved }: { id: string; resolved: boolean }) {
  const [error, action, pending] = useActionState(moderateSiteFeedback, "");
  return <form action={action} aria-busy={pending}>
    <input type="hidden" name="id" value={id} />
    <input type="hidden" name="action" value={resolved ? "reopen" : "resolve"} />
    <Button type="submit" variant={resolved ? "outline" : "primary"} disabled={pending}>
      {pending ? "Updating..." : resolved ? "Reopen" : "Resolve"}
    </Button>
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
  </form>;
}
