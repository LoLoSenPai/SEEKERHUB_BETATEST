import { InformationPage } from "@/src/components/layout/information-page";

export const metadata = { title: "Report abuse | SeekerHub" };

export default function AbusePage() {
  return <InformationPage title="Report abuse" contact="Send a report to SeekerHub"
    summary="If you suspect an unsafe or impersonated app, stop testing. You do not need to install it or connect a wallet to report it.">
    <h2>What to include</h2>
    <p>Tell us the app name, publisher, version or Android package if known, where you found it, and what concerned you. Include a redacted screenshot if helpful.</p>
    <h2>Keep your access private</h2>
    <p>Do not send invitation links, login links, APK files, passwords, private keys or wallet recovery phrases. We can follow up if we need more details.</p>
    <h2>Reporting a bug instead?</h2>
    <p>Open My betas, choose the build you tested and use Feedback to reach its publisher. For safety concerns, use Report this beta on the listing or contact us below.</p>
  </InformationPage>;
}
