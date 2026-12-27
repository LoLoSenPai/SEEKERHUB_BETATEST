# SeekerHub Classic redesign QA - 2026-12-27

## Reference and scope

- Chosen design: Classic, dark publisher workspace, two private builds, 0.7.1 selected, no wallet required. Local reference: `exec-d7b9fac2-4b54-475c-a832-a0db477a36bc.png` (1487 x 1058 px).
- Final capture: `output/classic-local5/classic-Classic-private-bu-b2252-ames-and-viewport-integrity/builds-1487.png`. Matched 1487 x 1058 CSS viewport at DPR 1, 1487 x 1058 image. No browser chrome, stretching or independent scaling. Compared full frames at equal scale, then the same x=819, y=273, w=635, h=403 crop in both.
- Local comparison gallery: `output/classic-review/index.html` (18 views, 66 captures). Evidence is local, not committed or bundled in the website. Next production build at 127.0.0.1:3100 with isolated PostgreSQL and MinIO. Aster Trails replaces the reference app with test content and its own icon and banner.

## Findings and iterations

| Priority | Observed | Correction and verification |
| --- | --- | --- |
| P1 | The Builds tab and release URL showed different pages. Leaving a build lost its visibility controls. | Both render the same workspace. Select 0.4.1, follow Invite links, then Builds: same version and action in Brave and E2E. Switching versions in the invitation form also updates the return link. |
| P1 | First publish could keep the pre-upload list; an invalid invitation scope could select a different build. | Explicit published release URL, no silent fallback to a different audience. Covered first publish, invalid selection, public and private flows in the final run. |
| P1 | The wallet entry added a step and the email confirmation lost the return path. | Restored the direct wallet action and continuation link; exercised sign-in, recovery and return navigation. |
| P2 | Internal guest emails, brown active states, mismatched radii and equally prominent details made the previous layout hard to scan. | Project-scoped guest labels, consistent tabs, cool active indicators, version and visibility first, details collapsed. Checked Testers, Feedback, account controls and both themes. |
| P2 | First capture used the default light theme. The dark pass still had a header seam and undersized controls and counts. | Forced matching theme for comparison, blended the horizon and increased type contrast and scale. Kept DM Sans for text; Manrope replaces Outfit for headings. |
| P1 | Narrow screens wrapped the picker and a 320 x 568 viewport left the bottom of the visibility button under navigation. | Native mobile picker and compact short-screen header. At 320 x 568 the button now ends at y=444, above navigation at y=495. Verified 390 x 844 and desktop too. |

Earlier passes: `output/classic-cycle2/submission-transitions-the-2d062-luding-after-switching-tabs/builds-desktop.png`, `output/classic-local3/classic-Classic-private-bu-b2252-ames-and-viewport-integrity/builds-1487.png`, `output/classic-local4/classic-Classic-private-bu-b2252-ames-and-viewport-integrity/builds-320.png`. Post-fix: `output/classic-local5/classic-Classic-private-bu-b2252-ames-and-viewport-integrity/` (builds-320.png, builds-390.png, builds-1487.png, builds-2560.png, modal, preview and adjacent tabs).

## Final comparison

- Full frame: left rail about 312 px vs 314 in the concept; the cyan horizon ends at y=214 vs 213. App identity, five tabs, two-column picker and details align. The project-specific illustration and additional collapsed access, analytics and management controls are intentional.
- Focus area: version, 204 MB, privacy, invitation and wallet conditions, primary visibility action, invitation link and the 1 request / 0 reports row are visible together. Below, two tasks render without Markdown markers. Technical details remain accessible.
- Checked widths from 320 to 2560, keyboard and Escape handling, scoped axe scans and Brave at 2560 x 1277. The only Brave console errors observed were Ethereum provider conflicts from browser extensions, not app errors.
- Lint, typecheck, production build, 879 unit tests, 110 integration tests, 31 E2E and two APK worker packaging tests passed. Production dependency audit: no moderate, high or critical findings. Test wallet and APK fixtures do not validate a real device or wallet. No production data, deployment or publication used.

final result: passed

---

# SeekerHub flight redesign QA - 2026-12-18

## Evidence

Production-mode Next build at `http://127.0.0.1:3100/`, isolated PostgreSQL and MinIO. The following are local Playwright captures, without browser chrome, at DPR 1. Paths are relative to `output/design-regression/`.

| State | Concept (pixels) | Implementation (CSS pixels) |
| --- | --- | --- |
| Light home | `C:/Users/loicd/.codex/generated_images/019d35df-5f08-7350-b934-2c34485a3b2d/exec-aff6a21f-d702-42e9-a5c5-5dc77114f710.png` (1536 x 1024) | `accessibility-public-pages-0fa5b-ns-at-1440px-in-both-themes/homepage-hero-light-1440.png` (1440 x 900) |
| Publisher inbox, selected report and draft | `C:/Users/loicd/.codex/generated_images/019d35df-5f08-7350-b934-2c34485a3b2d/exec-709abef4-4010-4c62-8c06-c2c6f6f7c587.png` (1536 x 1024) | `project-media-builder-adds-5aa4c-ster-can-return-to-feedback/feedback-inbox.png` (1536 x 1024, dark) |
| SGT invitation | `C:/Users/loicd/.codex/generated_images/019d35df-5f08-7350-b934-2c34485a3b2d/exec-785ea244-f2ed-4238-abde-f218a64b158d.png` (852 x 1846) | `project-media-builder-adds-5aa4c-ster-can-return-to-feedback/invite-sgt-mobile.png` (390 x 844) |
| Unlocked release | `C:/Users/loicd/.codex/generated_images/019d35df-5f08-7350-b934-2c34485a3b2d/exec-578db76f-aba3-4b82-a64a-478792f91701.png` (852 x 1846) | `project-media-builder-adds-5aa4c-ster-can-return-to-feedback/tester-media-mobile.png` (390 x 844) |

## Comparison and corrections

Each concept and final capture was reviewed together at a common display width. The full view resolved text, controls and artwork boundaries; no extra crop was needed. This is a layout and visual hierarchy comparison, not a pixel match across different data, themes or viewport sizes.

- Home: the two-line headline with orange emphasis and ink underline, plane, mascot, colored trails and coastline follow the concept. Kept the theme switch and separate night illustration. Relaxed heading tracking, removed the logo background artifact, restored the underline in dark mode and moved the trail clear of the tablet demo link. Checked both themes and narrow layouts.
- Publisher: the rail, project heading, selected issue and reply panel retain the concept's structure. The capture uses the dark palette and one real test report. Manage invites replaces indiscriminate copying of a potentially scoped link. A shared logo size and loading behavior fixed the desktop image readiness check. Corrected the low-contrast project description and reran the accessibility check. The draft survives search and the publisher can request a retest.
- Tester: the uploaded Orbit Notes fixture replaces fictional game media. Both mobile states retain the banner, overlapping icon and app identity. The locked state explains exactly what signing authorizes. The unlocked state keeps download and feedback above the fold, showing actual test instructions rather than inventing checklist items.

## Validation boundary

Lint, TypeScript, production build, 613 unit tests, 89 integration tests and 26/26 browser scenarios passed locally. The browser suite includes light/dark overflow and accessibility checks at 320, 390 and 1440 px, a synthetic APK round trip and simulated wallet flows. This does not certify physical wallet prompts, live SGT ownership, production storage, email delivery or deployment. Both new migrations were exercised locally only.

final result: passed

---

# Redesign QA - 2026-11-08

## Evidence and scope

- Source visual truth: `C:/Users/loicd/.codex/generated_images/019d35df-5f08-7350-b934-2c34485a3b2d/exec-aa8174ff-c300-4854-874d-3e9b21a26f92.png`.
- Implementation: `http://127.0.0.1:3100`, production-mode Next build, isolated PostgreSQL/MinIO only.
- Desktop capture: `output/design-qa/builder-media-desktop.png` (1440 x 900 CSS/pixels, DPR 1).
- Mobile capture: `output/design-qa/tester-media-mobile.png` (390 x 844 CSS/pixels, DPR 1).
- Additional states: `output/design-qa/builder-fallback-desktop.png`, `output/design-qa/tester-dark-mobile.png` (full-page).
- Source is a 1717 x 916 concept board containing desktop and mobile panels, not a single browser viewport. Its panel dimensions and fictional content differ from the runtime. The comparison is directional, not a pixel-diff claim. All captures are content-only, without browser chrome or device frames.
- Source and both implementation captures were opened together in one comparison input after the fixes below. Typography, controls and spacing were readable at that resolution; an extra crop was not needed to resolve a remaining ambiguity.

## Comparison

- **Typography:** retained Manrope and the existing monospaced labels. The app name, primary action and section headings have distinct weights and sizes. The concept's fictional publisher name is not fabricated in the app; long account identifiers truncate inside the sidebar and remain available in the account menu.
- **Layout:** black fixed desktop sidebar, blue app header, contextual next action, release list and right-hand app presentation follow the selected direction. Desktop spacing adapts to 1440 px rather than stretching the narrower concept panel. At 390 px the sidebar becomes a small header and bottom navigation. Download stays above the fold, including with a banner. Technical details and feedback are collapsed initially.
- **Color:** near-black primary actions/sidebar, icy light surfaces, blue atmosphere and restrained warm feedback accents match the chosen direction. Dark mode preserves legibility. Axe reports no violations in the passing media scenario and builder/tester scenarios, including light/dark checks. Contrast measurements wait for the opacity reveal to finish rather than disabling a contrast rule.
- **Images:** the decorative atmosphere is a generated image asset, not a CSS/SVG imitation. Actual uploaded images are normalized WebP and served through private authorized URLs. Banner width/crop is correct. Screenshots use `object-contain` so product content is not cropped. The automation uploads the atmosphere as clearly synthetic test media to exercise all three types; it is not presented as a real Orbit Notes screenshot. No fictional app logo, publisher/avatar or mock screenshots are inserted into production data. Empty media uses an explicit app fallback and guidance.
- **Copy and controls:** My apps / Feedback / Account provides a permanent way back for testers. The builder has Builds / Invite links / Testers / Feedback / App profile, a real upload/invite next step and a usable account menu. Operational Trash and workspace switching intentionally replace the concept's generic Settings item. No fake unread badge or unimplemented preview control was added.

## Comparison history and fixes

1. **P2: duplicated mobile page introduction and landmark coverage.** Compact tester/project headers now let app identity lead, and the main landmark includes the page heading. Post-fix evidence: mobile capture and passing Axe scenarios.
2. **P2: sticky publication actions overlapped mobile navigation/focused fields.** The CTA is offset above the bottom navigation and form scroll margins reserve its height. Post-fix evidence: 390 px publication journey verifies focused fields remain visible and clear of the footer.
3. **P2: banner could collapse to a partial width with fixed height.** Added an explicit full-width banner container. Post-fix evidence: both final media captures show full-width banners in their allocated columns.
4. **P2: pre-hydration media interaction could be lost.** Upload controls remain disabled until hydration and busy during requests. SSR/hydration regression tests and the real three-image UI upload now pass.
5. An initial screenshot showed a loading skeleton, not the target state; it was rejected as comparison evidence. Captures now wait for the app heading, fonts and reveal animation. Playwright keeps caret styles unchanged to avoid modifying server markup before hydration.

## Validation and remaining boundary

- Passing browser scenarios cover actual synthetic APK upload/publication/download byte equality, invitation claiming, feedback persistence, account navigation, private image upload/access denial, storage accounting, keyboard focus, mobile overflow and light/dark accessibility scans.
- Manual browser review checked the app page, mobile download position, account menu, theme switching, feedback disclosure and persistent Feedback navigation. The inspected mobile tab had no console errors.
- Final complete E2E run: **20/20 pass in 49.9 seconds**. Repeated wallet and guest runs initially shared the loopback IP and reached the real claim rate limit (HTTP 429). Each scenario now has a stable isolated client IP; claim responses are asserted explicitly. No application protection was disabled and no rate-limit counters are cleared. The wallet scenarios also passed twice consecutively in isolation.
- Typecheck and targeted test lint pass. The prior complete checks passed 355 unit tests, 80 integration tests, lint, production build and the isolated deployment-artifact gate.
- Real Seed Vault/MWA prompts, live SGT verification, delivered email, production R2 and deployment are not validated by local browser emulation. After this QA pass, the user authorized rollout and the media migration was applied to Neon following a verified private backup/restore rehearsal; deployment status is tracked separately in `docs/beta-readiness.md`.

## Remaining checklist

- Completed: resolve test isolation, rerun wallet scenarios and the complete browser suite; lint, typecheck and whitespace checks pass.
- Completed: explicit approval and production media migration. Verify the authorized Vercel rollout from main separately from this local design QA.
- Run the physical-device and production smoke checks documented in `docs/beta-readiness.md`.

No actionable P0/P1/P2 visual or local functional findings remain in the reviewed scope. Physical-device, production-service and deployment boundaries above remain explicit follow-up gates, not implied passes.

final result: passed
