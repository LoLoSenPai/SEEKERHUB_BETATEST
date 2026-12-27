import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import BuilderOnboardingPage from "@/app/(builder)/builder/onboarding/page";
import { enrollBuilderAction, setFeedbackEmailsAction } from "./actions";
import { FeedbackEmailToggle } from "./feedback-emails";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), builder: vi.fn(), upsert: vi.fn(), update: vi.fn(), refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(url); } }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }));
vi.mock("@/src/lib/session", () => ({
  getSession: mocks.session, requireSession: mocks.session, requireBuilderSession: mocks.builder,
}));
vi.mock("@/src/lib/db", () => ({
  prisma: {
    builderProfile: { update: mocks.update, findUnique: async () => null },
    $transaction: (run: (tx: unknown) => unknown) => run({
      builderProfile: { upsert: mocks.upsert }, auditLog: { create: vi.fn() },
    }),
  },
}));
vi.mock("@/src/components/layout/dashboard-frame", () => ({
  DashboardFrame: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/src/components/auth/add-account-email-form", () => ({ AddAccountEmailForm: () => null }));

const user = { id: "owner", email: "private@example.test", emailVerified: true, isAnonymous: false };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user });
  mocks.builder.mockResolvedValue({ user });
});

it("offers an optional, initially unchecked subscription", async () => {
  const html = renderToStaticMarkup(await BuilderOnboardingPage({ searchParams: Promise.resolve({}) }));
  const input = html.match(/<input[^>]*name="feedbackEmails"[^>]*>/)?.[0];
  expect(input).toContain('type="checkbox"');
  expect(input).not.toMatch(/checked|required/);
  expect(html).not.toContain(user.email);
});

it.each([undefined, "on", "false"])("applies consent %s only to a newly created profile", async value => {
  const form = new FormData();
  form.set("userId", "other");
  if (value) form.set("feedbackEmails", value);
  await expect(enrollBuilderAction(form)).rejects.toThrow(/^\/builder$/);
  expect(mocks.upsert).toHaveBeenCalledWith({
    where: { userId: user.id }, create: { userId: user.id, feedbackEmails: value === "on" }, update: {},
  });
});

it("does not include the account email in the verification redirect", async () => {
  mocks.session.mockResolvedValue({ user: { ...user, emailVerified: false } });
  await expect(enrollBuilderAction(new FormData())).rejects.toThrow(/^\/verify-email\?returnTo=%2Fbuilder%2Fonboarding%3FreturnTo%3D%252Fbuilder$/);
  expect(mocks.upsert).not.toHaveBeenCalled();
});

it.each([true, false])("renders and saves %s for the authenticated publisher only", async enabled => {
  const html = renderToStaticMarkup(createElement(FeedbackEmailToggle, { enabled }));
  expect(html).toContain(`aria-checked="${enabled}"`);
  expect(html).toContain("across all your apps at most once an hour");
  expect(html).toContain("even when summaries are off");
  await expect(setFeedbackEmailsAction(enabled)).resolves.toBe(true);
  expect(mocks.builder).toHaveBeenCalledWith("/builder/feedback");
  expect(mocks.update).toHaveBeenCalledWith({
    where: { userId: user.id, status: "ACTIVE" }, data: { feedbackEmails: enabled },
  });
  expect(mocks.refresh).toHaveBeenCalledWith("/builder/feedback");
});

it.each([{ isAnonymous: true }, { emailVerified: false }, { email: "wallet@seekerhub.local" }])(
  "rejects ineligible accounts: %o", async override => {
    mocks.builder.mockResolvedValue({ user: { ...user, ...override } });
    await expect(setFeedbackEmailsAction(true)).resolves.toBe(false);
    expect(mocks.update).not.toHaveBeenCalled();
  },
);

it("rejects a client-supplied profile instead of a boolean", async () => {
  // @ts-expect-error Invalid payload from an untyped client.
  await expect(setFeedbackEmailsAction({ userId: "other", enabled: true })).resolves.toBe(false);
  expect(mocks.update).not.toHaveBeenCalled();
});

it("preserves authentication redirects and reports failed writes without refreshing", async () => {
  mocks.builder.mockRejectedValueOnce(new Error("/sign-in"));
  await expect(setFeedbackEmailsAction(true)).rejects.toThrow("/sign-in");
  expect(mocks.update).not.toHaveBeenCalled();
  mocks.update.mockRejectedValueOnce(new Error("unavailable"));
  await expect(setFeedbackEmailsAction(false)).resolves.toBe(false);
  expect(mocks.refresh).not.toHaveBeenCalled();
});
