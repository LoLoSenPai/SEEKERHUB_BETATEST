import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import GroupsPage from "@/app/(builder)/builder/apps/[slug]/groups/page";
import { getProjectInvitations } from "@/src/features/projects/queries";
import { getProjectTesterLabel } from "@/src/lib/tester-identity.server";

const findProject = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/src/lib/db", () => ({ prisma: { appProject: { findFirst: findProject } } }));
vi.mock("@/src/lib/session", () => ({
  requireBuilderSession: async () => ({ user: { id: "owner", email: "owner@example.test" } }),
}));
vi.mock("@/src/components/layout/dashboard-frame", () => ({
  DashboardFrame: ({ children }: { children: ReactNode }) => children,
}));

const guest = { id: "tester", isAnonymous: true, name: "Anonymous", email: "temp-user@seekerhub.local" };
const label = getProjectTesterLabel("my-app", guest);

async function renderGroups(projectRevoked: boolean) {
  const tester = { id: "removed", projectId: "app", userId: "tester", user: guest, revokedAt: new Date() };
  const active = { id: "current", projectId: "app", userId: "active-id",
    user: { id: "active-id", isAnonymous: false, name: "Mika", email: "current@example.test" }, revokedAt: null };
  findProject.mockResolvedValueOnce({
    id: "app", name: "App", slug: "my-app", releases: [], inviteLinks: [],
    testerGroups: [{ id: "qa", name: "QA", memberships: [tester, active] }],
    testerAccesses: [active, { ...tester, revokedAt: projectRevoked ? new Date() : null }],
  });
  return renderToStaticMarkup(await GroupsPage({ params: Promise.resolve({ slug: "my-app" }) }));
}

it("does not fetch membership or tester details on the invitation screen", async () => {
  await getProjectInvitations("my-app", "owner");
  const select = findProject.mock.lastCall?.[0].select;
  expect(select.testerGroups.select).toEqual({ id: true, name: true });
  expect(select.testerAccesses).toBeUndefined();
  expect(select.releases.select.feedbackReports).toBeUndefined();
});

it("shows revoked testers separately and offers a confirmed new invitation only for the revoked row", async () => {
  const html = await renderGroups(false);
  const select = findProject.mock.lastCall?.[0].select;
  expect(select.inviteLinks).toBeUndefined();
  expect(select.testerGroups.select.memberships.where).toBeUndefined();
  for (const relation of [select.testerGroups.select.memberships, select.testerAccesses]) {
    expect(relation.select.user.select).toEqual({ id: true, name: true, isAnonymous: true });
  }
  const [groups, app] = html.split('id="project-access"');
  const [active, revoked] = groups.split("Removed from this group");
  expect(html).not.toMatch(/Anonymous|@seekerhub.local|current@example.test/);
  expect(app).toContain(label);
  expect(app).toContain("Mika");
  expect(app).toContain('name="userId" value="tester"');
  expect(active).toContain("Mika");
  expect(active).toContain("Remove from group");
  expect(active).toMatch(/<input(?=[^>]*name="confirmGroupRemoval")(?=[^>]*required)/);
  expect(active).not.toContain(label);
  expect(revoked).toContain(label);
  expect(revoked).toContain('value="removed"');
  expect(revoked).toContain("Allow a new invitation to QA only.");
  expect(revoked).toMatch(/<input(?=[^>]*name="confirmGroupInvite")(?=[^>]*required)/);
  expect(revoked).not.toContain("Remove from group");
  expect(html).not.toContain('name="confirmProjectReactivation"');
});

it("requires project reactivation first and hides the group action while blocked", async () => {
  const html = await renderGroups(true);
  expect(html).toContain("Blocked for this app");
  expect(html).toContain('href="#project-access"');
  expect(html).toMatch(/<input(?=[^>]*name="confirmProjectReactivation")(?=[^>]*required)/);
  expect(html).not.toContain("Allow new invite");
  expect(html).not.toContain('name="confirmGroupInvite"');
});
