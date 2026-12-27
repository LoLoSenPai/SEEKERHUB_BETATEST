import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Select } from "@/src/components/ui/select";
import { Textarea } from "@/src/components/ui/textarea";
import { betaCategories, type Beta } from "@/src/features/releases/release-wizard";

export type ListingDetails = Omit<Beta, "mode">;

export function ListingFields({ details, onChange }: {
  details: ListingDetails;
  onChange: (value: ListingDetails) => void;
}) {
  const { publisherName, category, testingFocus } = details;
  const update = (patch: Partial<ListingDetails>) => onChange({ publisherName, category, testingFocus, ...patch });
  return <>
    <div className="grid gap-4 xl:grid-cols-2">
      <div className="grid min-w-0 content-start gap-2">
        <Label htmlFor="beta-publisher">Public publisher name</Label>
        <Input id="beta-publisher" name="publisherName" autoComplete="off" value={publisherName} required minLength={2} maxLength={64}
          aria-describedby="publisher-help" onChange={event => update({ publisherName: event.target.value })} />
        <p id="publisher-help" className="text-xs leading-5 text-muted-foreground">Shown to testers. Use your studio or team name, not your email.</p>
      </div>
      <div className="grid min-w-0 content-start gap-2">
        <Label htmlFor="beta-category">Category</Label>
        <Select id="beta-category" name="betaCategory" value={category}
          onChange={event => update({ category: event.target.value as ListingDetails["category"] })}>
          {Object.entries(betaCategories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </Select>
      </div>
    </div>
    <div className="grid gap-2">
      <Label htmlFor="beta-focus">Testing focus</Label>
      <Textarea id="beta-focus" name="testingFocus" required maxLength={500} value={testingFocus}
        placeholder="Try signing in and tell us where you get stuck." aria-describedby="focus-help"
        onChange={event => update({ testingFocus: event.target.value })} />
      <p id="focus-help" className="text-xs text-muted-foreground">Shown before joining. {testingFocus.length} / 500</p>
    </div>
  </>;
}
