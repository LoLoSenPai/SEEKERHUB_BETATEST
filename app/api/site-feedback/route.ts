import { queueNotification, scheduleNotifications } from "@/src/features/notifications/queue";
import { submitSiteFeedback } from "@/src/features/site-feedback/submit";

export const runtime = "nodejs";

export function POST(request: Request) {
  return submitSiteFeedback(request, { queueNotification, scheduleNotifications });
}
