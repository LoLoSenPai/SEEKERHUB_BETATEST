import Link from "next/link";
import { InformationPage } from "@/src/components/layout/information-page";

export const metadata = { title: "Terms | SeekerHub" };

export default function TermsPage() {
  return <InformationPage title="Terms of use" contact="Questions about these terms"
    summary="SeekerHub is a private beta testing tool. It is not an app store, a security certification service or an endorsement by Solana Mobile.">
    <h2>When publishing</h2>
    <p>Only share apps, artwork and content you have permission to distribute. Describe the build accurately, including what it does, what you want tested and any sensitive permissions. You are responsible for your APK and your use of tester data.</p>
    <p>Do not distribute malware, impersonate another publisher, request recovery phrases, evade quotas or bypass access rules. We may suspend access or remove harmful content.</p>
    <h2>When testing</h2>
    <p>Only install APKs from publishers you trust. Archive and signing markers are checked, but this is not full cryptographic signature verification or a malware scan. A beta can crash, change or lose data. Avoid using valuable accounts, funds or production data to test it.</p>
    <p>Respect private links and files. Only share them if the publisher allows it. Anyone with an invite may see the listing and screenshots. Chat previews can persist after a link expires.</p>
    <h2>Access and storage</h2>
    <p>Publishers choose access rules and may revoke access. A beta can end or reach its limits. Keep your own backup of APKs and important reports. Files in trash still use storage until they are purged.</p>
    <p>See how we handle <Link href="/privacy" className="font-semibold underline">your information</Link> or <Link href="/abuse" className="font-semibold underline">report a concern</Link>.</p>
  </InformationPage>;
}
