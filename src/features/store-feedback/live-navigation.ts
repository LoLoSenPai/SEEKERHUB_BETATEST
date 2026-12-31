import type { LivePage } from "./live-types";

type Inbox = Pick<LivePage, "id" | "before" | "inbox" | "focusedId">;

export function inboxPath({ id, before, inbox }: Inbox, threadId?: string) {
  const query = new URLSearchParams();
  if (before) query.set("before", before);
  if (inbox) query.set("inbox", inbox);
  if (threadId) query.set("thread", threadId);
  return "/live/" + encodeURIComponent(id) + (query.size ? "?" + query : "");
}

// An ordinary refresh keeps drafts intact. Navigate only when the current
// slice can lose this thread, or to show a new report outside that slice.
export function afterLiveSave(data: Inbox, threadId?: string) {
  if (!data.inbox && !data.before && !data.focusedId) return;
  if (!threadId) return inboxPath({ id: data.id }) + "#live-threads";
  if (data.focusedId !== threadId) return inboxPath(data, threadId) + "#thread-" + encodeURIComponent(threadId);
}
