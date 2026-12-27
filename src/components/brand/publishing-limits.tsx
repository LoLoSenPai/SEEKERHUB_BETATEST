export function PublishingLimits() {
  return <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm leading-6">
    <h2 className="font-bold text-foreground">Default publishing limits</h2>
    <ul className="flex flex-wrap gap-x-5 text-muted-foreground">
      <li>1 app</li>
      <li>5 stored builds</li>
      <li>250 MiB max per APK</li>
      <li>1 GiB total storage</li>
    </ul>
    <details className="mt-1">
      <summary className="cursor-pointer font-semibold text-brand">How uploads and Trash affect your limits</summary>
      <div className="mt-2 max-w-prose space-y-2 text-muted-foreground">
        <p>Each upload temporarily reserves twice the APK size. A 250 MiB APK needs 500 MiB free. Uploads in progress also count toward your 5 builds.</p>
        <p>Apps and builds in Trash still count toward your limits. Space becomes available after permanent deletion and storage cleanup.</p>
      </div>
    </details>
  </div>;
}
