import { InformationPage } from "@/src/components/layout/information-page";

export const metadata = { title: "Privacy | SeekerHub" };

export default function PrivacyPage() {
  return <InformationPage title="Privacy" contact="Questions, access, corrections or deletion requests"
    summary="Your testing library is private. The publisher sees activity and feedback for their own apps, not the contents of your phone.">
    <h2>Accounts and invitations</h2>
    <p>SeekerHub uses session cookies, account identifiers and saved preferences to keep you signed in and restore your workspace. A guest has a browser-specific identity. Signing in can transfer your guest tests and reports to your account.</p>
    <p>We record invitations, places, page views, APK link requests and checklist progress to manage access and show publishers how a beta is going. A link request is not proof of installation. Publishers can see their tester list, including account emails where available.</p>
    <h2>Open betas</h2>
    <p>Anyone can see a public beta in Explore after review. An unlisted beta is accessible to anyone with its link. These pages show the submitted app name, declared publisher, description, images, version, package name, testing focus and access requirements, not the tester list or feedback.</p>
    <p>Browsing does not enroll you. Joining saves the build in My betas. The publisher can see your participation. Reports sent through Report this beta go to moderators, not to the publisher or other testers. They may include your account identifier when you are signed in.</p>
    <h2>What you share</h2>
    <p>Reports, replies and retest results are shared with the publisher. You can turn off browser and operating system names before sending feedback. Optional screenshots are re-encoded without metadata. They are accessible for up to 30 days and queued for automatic removal after that.</p>
    <p>Only opt in to email on a report if you want reply and retest alerts. Turn them off in Feedback. Account verification, login and password recovery emails are separate.</p>
    <p>Publishers can opt in to grouped tester updates in Feedback. Listing decisions and distribution holds are separate service emails. Moderators receive alerts about submissions, reports and site feedback. Alerts link to your workspace rather than including messages, screenshots or APK links.</p>
    <h2>Optional AI connections</h2>
    <p>Publishers can connect their own AI assistant to selected apps. All three modes let it read app and build information, aggregate statistics, feedback conversations and attached screenshots. The publisher’s AI provider may process or retain this content. Avoid including personal information or secrets in reports and images.</p>
    <p>Read Only allows no changes on SeekerHub. Ask Before Acting requires the publisher to confirm each upload or action in their browser before any file is sent or change is made. Full Access allows uploads and actions, including publishing, without publisher confirmation. Explore moderation still applies. Older connections keep their original permissions.</p>
    <p>Connect AI shows recent activity such as the connection name, app, action and outcome. Activity entries are queued for removal after 30 days. Pending changes are stored for review and expire after 30 minutes at most. Publishers can revoke tokens at any time. This cancels pending requests but does not erase information already shared with an assistant.</p>
    <h2>Feedback about SeekerHub</h2>
    <p>Messages sent through our contact form go to SeekerHub administrators, not app publishers. A message may be linked to your account when signed in. We only offer a reply to your verified account email if you ask for one. Resolved messages are queued for deletion after 90 days.</p>
    <h2>Community activity</h2>
    <p>We count visits to the home, Explore and sign-in or sign-up pages, plus selected button clicks. These counters use the UTC day, page or action and a short list of campaign sources. We do not store full URLs, referrers, account IDs or IP addresses in these counters, and do not use tracking cookies. We skip counting when Do Not Track or Global Privacy Control is enabled. Counters are cleaned up after 90 days.</p>
    <p>Administrators can export aggregate counts of testing activity, including feedback, retests and token checks, to measure community impact. The export contains no account details, wallet addresses or individual app data.</p>
    <h2>Wallets and devices</h2>
    <p>We store linked public addresses and verification results. Public blockchain data may be queried through a Solana RPC provider to check token ownership or display a name. An SGT check is valid for 24 hours and does not identify a physical phone. We never need a seed phrase or private key.</p>
    <h2>Storage and access</h2>
    <p>SeekerHub uses Vercel for hosting, Neon for database records, Cloudflare R2 for APKs and app artwork, and Resend for email. Technical logs and rate limits help us operate the service and prevent abuse. Support administrators may need access when investigating a report.</p>
    <p>Account records and beta history are kept to provide access and track reports. Trashed builds normally have a seven-day recovery period before cleanup. Publishers may retain copies of feedback. Chat services can cache invitation previews when someone shares a link.</p>
    <h2>Your choices</h2>
    <p>Contact us about your information or to request deletion. Include your account email or public address, never credentials. We may ask you to verify ownership. You can also contact your local data protection authority.</p>
  </InformationPage>;
}
