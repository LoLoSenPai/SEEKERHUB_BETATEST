import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import GroupsPage from "@/app/(builder)/builder/apps/[slug]/groups/page";
import { getProjectForOwner } from "@/src/features/projects/queries";

const findProject = vi.hoisted(() => vi.fn());
vi.mock("@/src/lib/db", () => ({ prisma: { appProject: { findFirst: findProject } } }));
vi.mock("@/src/lib/session", () => ({
  requireBuilderSession: async () => ({ user: { id: "owner", email: "owner@example.test" } }),
}));
vi.mock("@/src/components/layout/dashboard-frame", () => ({
  DashboardFrame: ({ children }: { children: ReactNode }) => children,
}));

async function renderGroups(projectRevoked: boolean) {
  const tester = { id: "removed", projectId: "app", userId: "tester", user: { email: "removed@example.test" }, revokedAt: new Date() };
  const active = { id: "current", projectId: "app", userId: "current", user: { email: "current@example.test" }, revokedAt: null };
  findProject.mockResolvedValueOnce({
    id: "app", name: "App", slug: "my-app", releases: [], inviteLinks: [],
    testerGroups: [{ id: "qa", name: "QA", memberships: [tester, active] }],
    testerAccesses: [active, { ...tester, revokedAt: projectRevoked ? new Date() : null }],
  });
  return renderToStaticMarkup(await GroupsPage({ params: Promise.resolve({ slug: "my-app" }) }));
}

it("keeps revoked memberships out of other owner views", async () => {
  await getProjectForOwner("my-app", "owner");
  expect(findProject.mock.lastCall?.[0].include.testerGroups.include.memberships.where).toEqual({ revokedAt: null });
});

it("shows revoked testers separately and offers a confirmed new invitation only for the revoked row", async () => {
  const html = await renderGroups(false);
  expect(findProject.mock.lastCall?.[0].include.testerGroups.include.memberships.where).toBeUndefined();
  const [active, revoked] = html.split("Revoked testers");
  expect(active).toContain("current@example.test");
  expect(active).toContain("Remove from group");
  expect(active).not.toContain("removed@example.test");
  expect(revoked).toContain("removed@example.test");
  expect(revoked).toContain('value="removed"');
  expect(revoked).toContain("Allow a new invitation to QA only.");
  expect(revoked).toMatch(/<input(?=[^>]*name="confirmGroupInvite")(?=[^>]*required)/);
  expect(revoked).not.toContain("Remove from group");
  expect(html).not.toContain('name="confirmProjectReactivation"');
});

it("requires project reactivation first and hides the group action while blocked", async () => {
  const html = await renderGroups(true);
  expect(html).toContain("Project access revoked");
  expect(html).toContain('href="#project-access"');
  expect(html).toMatch(/<input(?=[^>]*name="confirmProjectReactivation")(?=[^>]*required)/);
  expect(html).not.toContain("Allow new invite");
  expect(html).not.toContain('name="confirmGroupInvite"');
});
