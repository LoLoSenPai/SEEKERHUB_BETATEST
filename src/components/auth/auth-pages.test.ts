import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SignInPage from "@/app/(auth)/sign-in/page";
import SignUpPage from "@/app/(auth)/sign-up/page";
import ResetPasswordPage from "@/app/(auth)/reset-password/page";
import ForgotPasswordPage from "@/app/(auth)/forgot-password/page";
import MagicLinkSentPage from "@/app/(auth)/magic-link-sent/page";
import VerifyEmailPage from "@/app/(auth)/verify-email/page";
import AccountSuspendedPage from "@/app/(auth)/account-suspended/page";

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), redirect: vi.fn() }));
vi.mock("@/src/lib/session", () => ({ getSession: mocks.getSession }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  redirect: mocks.redirect,
}));
vi.mock("@/src/lib/auth-client", () => ({ authClient: {} }));
vi.mock("@/src/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("./sign-in-wallet", () => ({
  SignInWallet: ({ returnTo }: { returnTo: string }) => createElement("div", { "data-wallet-return-to": returnTo }, "Wallet sign in"),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSession.mockResolvedValue(null);
  mocks.redirect.mockImplementation((target) => { throw new Error(`redirect:${target}`); });
});

describe("auth page contracts", () => {
  const returnTo = "/invite/token?tab=build&from=test";
  const encoded = encodeURIComponent(returnTo);

  it.each([undefined, "", "   "])("offers recovery instead of an inactive reset form for token %s", async (token) => {
    const markup = renderToStaticMarkup(await ResetPasswordPage({ searchParams: Promise.resolve({ token, returnTo }) }));
    expect(markup).not.toContain("<form");
    expect(markup).toContain("Request a new link");
    expect(markup).toContain(`/forgot-password?returnTo=${encoded}`);
  });

  it("keeps the password route and destination through recovery", async () => {
    const forgot = renderToStaticMarkup(await ForgotPasswordPage({ searchParams: Promise.resolve({ returnTo }) }));
    expect(forgot).toContain(`/sign-in?method=password&amp;returnTo=${encoded}`);
    const reset = renderToStaticMarkup(await ResetPasswordPage({ searchParams: Promise.resolve({ returnTo, token: "secret-token" }) }));
    expect(reset).toContain('autoComplete="new-password"');
    expect(reset).not.toContain("secret-token");
  });

  it("separates retry from changing email and keeps verification editable", async () => {
    const email = "test+one@example.org";
    const searchParams = Promise.resolve({ email, returnTo });
    const sent = renderToStaticMarkup(await MagicLinkSentPage({ searchParams }));
    expect(sent).toContain(`/sign-in?returnTo=${encoded}&amp;email=${encodeURIComponent(email)}`);
    expect(sent).toContain(`href="/sign-in?returnTo=${encoded}"`);
    for (const Page of [SignInPage, VerifyEmailPage]) {
      const markup = renderToStaticMarkup(await Page({ searchParams }));
      expect(markup).toContain(`value="${email}"`);
      expect(markup).not.toContain("readOnly");
      if (Page === VerifyEmailPage) expect(markup).toContain(`/sign-up?returnTo=${encoded}`);
    }
  });

  it("keeps testing and support reachable during publishing suspension", () => {
    const markup = renderToStaticMarkup(AccountSuspendedPage());
    expect(markup).toContain('href="/tester"');
    expect(markup).toContain('href="/abuse"');
  });

  it.each([undefined, "builder", "tester"])("shows common methods for intent %s with one H1 and mobile form first", async (intent) => {
    const markup = renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve({ intent }) }));
    expect(markup.match(/<h1\b/g)).toHaveLength(1);
    expect(markup).toContain(intent === "builder" ? "Start publishing" : intent === "tester" ? "Return to testing" : "Sign in to SeekerHub");
    if (intent === "builder") expect(markup).toContain("Publishing requires a verified email");
    expect(markup).toContain("Send magic link");
    expect(markup).toContain("Use a password instead");
    expect(markup).toContain("Wallet sign in");
    expect(markup).toContain('class="order-1 w-full max-w-lg');
    expect(markup).not.toContain('name="password"');
  });

  it("selects existing password sign-in only through method=password", async () => {
    const markup = renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve({ intent: "tester", method: "password", returnTo: "/invite/token" }) }));
    expect(markup).toContain('name="password"');
    expect(markup).toContain("Use an email link instead");
    expect(markup).toContain('data-wallet-return-to="/invite/token"');
    expect(markup).toContain("Continue to your invitation");
  });

  it.each([SignInPage, SignUpPage])("redirects durable users to a safe target", async (Page) => {
    mocks.getSession.mockResolvedValue({ user: { isAnonymous: false } });
    await expect(Page({ searchParams: Promise.resolve({ returnTo: "//evil.example", intent: "tester" }) })).rejects.toThrow("redirect:/tester");
    await expect(Page({ searchParams: Promise.resolve({ returnTo: "/dashboard", intent: "builder" }) })).rejects.toThrow("redirect:/dashboard");
  });

  it.each([SignInPage, SignUpPage])("leaves anonymous sessions on the auth page for upgrade", async (Page) => {
    mocks.getSession.mockResolvedValue({ user: { isAnonymous: true } });
    await Page({ searchParams: Promise.resolve({ returnTo: "/dashboard" }) });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("renders neutral registration with one H1 and no wallet provider path", async () => {
    const markup = renderToStaticMarkup(await SignUpPage({ searchParams: Promise.resolve({}) }));
    expect(markup.match(/<h1\b/g)).toHaveLength(1);
    expect(markup).toContain("Create your SeekerHub account");
    expect(markup).toContain('name="password"');
    expect(markup).not.toContain("Wallet sign in");
    expect(markup).not.toMatch(/Builder registration|builder account|workspace/i);
  });
});
