"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/src/lib/db";
import { requireBuilderSession, requireSession } from "@/src/lib/session";
import { safeReturnTo } from "@/src/lib/redirect";
import { needsAccountEmail } from "@/src/lib/workspace";

export async function enrollBuilderAction(formData: FormData) {
  const requested = safeReturnTo(String(formData.get("returnTo") ?? ""), "/builder");
  const returnTo = requested.startsWith("/builder/onboarding") ? "/builder" : requested;
  const onboardingUrl = `/builder/onboarding?returnTo=${encodeURIComponent(returnTo)}`;
  const session = await requireSession();
  if (session.user.isAnonymous) redirect(`/sign-in?returnTo=${encodeURIComponent(onboardingUrl)}`);
  if (needsAccountEmail(session.user.email)) redirect(onboardingUrl);
  if (!session.user.emailVerified) redirect(`/verify-email?returnTo=${encodeURIComponent(onboardingUrl)}`);

  await prisma.$transaction(async (tx) => {
    await tx.builderProfile.upsert({
      where: { userId: session.user.id },
      create: { userId: session.user.id, feedbackEmails: formData.get("feedbackEmails") === "on" },
      update: {},
    });
    await tx.auditLog.create({
      data: {
        actorUserId: session.user.id,
        action: "builder.enrolled",
        targetType: "BuilderProfile",
        targetId: session.user.id,
      },
    });
  });
  redirect(returnTo);
}

export async function setFeedbackEmailsAction(enabled: boolean) {
  const { user } = await requireBuilderSession("/builder/feedback");
  if (typeof enabled !== "boolean" || user.isAnonymous || !user.emailVerified || needsAccountEmail(user.email)) {
    return false;
  }
  try {
    await prisma.builderProfile.update({
      where: { userId: user.id, status: "ACTIVE" },
      data: { feedbackEmails: enabled },
    });
  } catch {
    return false;
  }
  revalidatePath("/builder/feedback");
  return true;
}
