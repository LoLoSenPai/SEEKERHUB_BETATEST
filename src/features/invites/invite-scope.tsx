"use client";

import { useState } from "react";
import { FieldLabel } from "@/src/components/ui/field-help";
import { Select } from "@/src/components/ui/select";

type ReleaseChoice = { id: string; label: string; groupId: string | null; includesOlder: boolean };

export function InviteScope({ releases, initialId, groups }: {
  releases: ReleaseChoice[];
  initialId: string;
  groups: { id: string; name: string }[];
}) {
  const [releaseId, setReleaseId] = useState(initialId);
  const release = releases.find(item => item.id === releaseId);
  const requiredGroup = release?.groupId;
  function chooseRelease(id: string) {
    setReleaseId(id);
    // Let the project tabs follow an explicit choice without resetting the rest of the form.
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("releaseId", id);
    else url.searchParams.delete("releaseId");
    window.history.replaceState(null, "", url);
  }
  return <>
    <div className="grid min-w-0 gap-2">
      <FieldLabel htmlFor="releaseId" helpTitle="Release scope" help="Choose one version, or let eligible testers receive future releases with this link.">Release scope</FieldLabel>
      <Select id="releaseId" name="releaseId" value={releaseId} onChange={event => chooseRelease(event.target.value)} aria-describedby="scope-description">
        <option value="">All eligible versions</option>
        {releases.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </Select>
      <p id="scope-description" aria-live="polite" className="text-xs leading-5 text-muted-foreground">
        {!release ? "Includes current and future eligible versions." : release.includesOlder
          ? "Includes this version and eligible older builds, not future updates."
          : "This version only. Future releases need their own invitation."}
      </p>
    </div>
    <div className="grid min-w-0 gap-2">
      <FieldLabel htmlFor="testerGroupId" helpTitle="Tester group" help="Testers join this group only when they qualify and receive a place.">Tester group</FieldLabel>
      <Select key={releaseId} id="testerGroupId" name="testerGroupId" defaultValue={requiredGroup ?? ""}>
        {!requiredGroup && <option value="">No tester group</option>}
        {groups.filter(group => !requiredGroup || group.id === requiredGroup).map(group =>
          <option key={group.id} value={group.id}>{group.name}</option>)}
      </Select>
      {requiredGroup && <p className="text-xs text-muted-foreground">Required by this release.</p>}
    </div>
  </>;
}
