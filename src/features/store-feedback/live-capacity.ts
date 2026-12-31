// Every action appends one entry, including status changes. Even a legacy
// thread closed at 100 can reopen, request a retest, fail it and close.
export const replyLimit = 100;
export const entryLimit = replyLimit + 4;

export function threadCapacity(count: number) {
  const remaining = entryLimit - count;
  return {
    reply: count < replyLimit,
    reopen: remaining >= 4,
    retest: remaining >= 3,
    still_broken: remaining >= 2,
    confirm: remaining >= 1,
    close: remaining >= 1,
  };
}

export const fullCode = "LIVE_THREAD_FULL";
export const repliesFull = `This thread has reached the ${replyLimit}-entry reply limit. No more replies can be sent.`;
