import { z } from "zod";
import { canReply } from "./contact";
import { categories, messageError } from "./feedback";
import { auth } from "@/src/lib/auth";
import { prisma } from "@/src/lib/db";
import { getServerEnv } from "@/src/lib/env";
import { AppError } from "@/src/lib/errors";
import { readBoundedJson } from "@/src/lib/bounded-json";
import { logger } from "@/src/lib/logger";
import { consumeRateLimit } from "@/src/lib/rate-limit";

type Notifications = Pick<typeof import("@/src/features/notifications/queue"), "queueNotification" | "scheduleNotifications">;

const maxBytes = 8192;
const feedback = z.strictObject({
  category: z.enum(categories),
  message: z.string(),
  mayContact: z.boolean().default(false),
  website: z.literal("").optional(),
});

async function readFeedback(request: Request) {
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    throw new AppError("Use a JSON request body.", 415);
  }
  const parsed = feedback.safeParse(await readBoundedJson(request, maxBytes));
  if (!parsed.success) throw new AppError("Check your category and message.");
  const error = messageError(parsed.data.message);
  if (error) throw new AppError(error);
  return parsed.data;
}

function reply(body: { ok: true } | { error: string }, status: number) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function submitSiteFeedback(request: Request, { queueNotification, scheduleNotifications }: Notifications) {
  try {
    const origin = new URL(getServerEnv().BETTER_AUTH_URL).origin;
    const site = request.headers.get("sec-fetch-site");
    if (request.headers.get("origin") !== origin || (site && site !== "same-origin")) {
      throw new AppError("Request origin is not allowed.", 403);
    }
    // Keep a single IP budget even when an anonymous session is replaced.
    await consumeRateLimit({ request, action: "site-feedback.ip", limit: 3, windowMs: 3600_000 });
    const body = await readFeedback(request);
    const session = await auth.api.getSession({ headers: request.headers });
    const user = session?.user;
    if (user) {
      await consumeRateLimit({ request, action: "site-feedback.user", userId: user.id, limit: 3, windowMs: 3600_000 });
    }
    await prisma.$transaction(async tx => {
      const item = await tx.siteFeedback.create({
        data: {
          category: body.category, message: body.message.trim(), userId: user?.id ?? null,
          mayContact: body.mayContact && canReply(user),
        },
        select: { id: true },
      });
      await queueNotification(tx, { kind: "SITE_FEEDBACK", subjectId: item.id });
    });
  } catch (error) {
    if (error instanceof AppError && error.status < 500) {
      return reply({ error: error.message }, error.status);
    }
    // Database exceptions may include the message or account details.
    logger.error("site_feedback.submit_failed");
    return reply({ error: "Could not send feedback. Please try again later." }, 500);
  }
  try {
    scheduleNotifications();
  } catch {
    // The outbox entry is already durable. Do not encourage duplicate submissions.
    logger.error("site_feedback.schedule_failed");
  }
  return reply({ ok: true }, 201);
}
