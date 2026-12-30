import { Button } from "@/src/components/ui/button";
import { storeVisibilities, type StoreVisibility } from "./visibility";

export const visibilityOptions = {
  PRIVATE: {
    label: "Private",
    details: "Only invited testers can send new feedback. Hidden from Explore.",
    leaving: "All invitation links and access granted by accepted invitations will be revoked.",
  },
  UNLISTED: {
    label: "Unlisted",
    details: "Anyone with the link can open the page and sign in to send feedback. Hidden from Explore.",
    leaving: "The current link will stop working. Choosing Unlisted again creates a new link.",
  },
  PUBLIC: {
    label: "Public in Explore",
    details: "Anyone can find your app in Explore. Signed-in users can send you private feedback.",
    leaving: "The public link will stop accepting new feedback. Making the page public again restores the same link.",
  },
} satisfies Record<StoreVisibility, { label: string; details: string; leaving: string }>;

export function availableVisibilities(allowPublic: boolean): StoreVisibility[] {
  return storeVisibilities.filter(mode => mode !== "PUBLIC" || allowPublic);
}

export function VisibilityConfirmation({ current, target, pending, onCancel, onConfirm }: {
  current: StoreVisibility;
  target: StoreVisibility | "rotate";
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return <div className="space-y-3 rounded-xl border border-border bg-background p-4">
    {target === "rotate" ? <p>Replace the unlisted link? The current link will stop working immediately. Share the new link with your testers.</p> :
      <><p><strong>{visibilityOptions[target].label}</strong>. {visibilityOptions[target].details}</p>
        <p>{visibilityOptions[current].leaving}</p></>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onCancel}>Cancel</Button>
      <Button type="button" size="sm" disabled={pending} onClick={onConfirm}>
        {pending ? "Updating..." : target === "rotate" ? "Confirm rotation" : "Confirm " + target.toLowerCase()}
      </Button>
    </div>
  </div>;
}

export function VisibilityOptions({ allowPublic, disabled, value, onChange }: {
  allowPublic: boolean;
  disabled: boolean;
  value: StoreVisibility;
  onChange: (value: StoreVisibility) => void;
}) {
  return <fieldset disabled={disabled} className="grid gap-2">
    <legend className="mb-3 text-sm font-bold">Who can send new Store feedback?</legend>
    {availableVisibilities(allowPublic).map(mode => {
      const { label, details } = visibilityOptions[mode];
      return <label key={mode} className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-4 text-sm has-checked:border-brand has-checked:bg-brand-soft">
        <input type="radio" name="visibility" value={mode} aria-label={label} aria-describedby={"visibility-" + mode}
          checked={value === mode} onChange={() => onChange(mode)} />
        <span><strong>{label}</strong>
          <span id={"visibility-" + mode} className="mt-1 block text-xs leading-5 text-muted-foreground">{details}</span></span>
      </label>;
    })}
  </fieldset>;
}
