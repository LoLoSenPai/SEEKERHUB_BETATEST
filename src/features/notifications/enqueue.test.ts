import type { Prisma } from "@prisma/client";
import { expect, it, vi } from "vitest";
import { queueStoreActivity } from "./enqueue";

const input = {
  ownerId: "owner", testerId: "tester", publisher: true, notifyByEmail: true, unreadAt: new Date(),
};

function outbox() {
  const findFirst = vi.fn().mockResolvedValue({ email: "private@example.test" });
  const createMany = vi.fn().mockResolvedValue({ count: 1 });
  const tx = { user: { findFirst }, notificationJob: { createMany } } as unknown as Prisma.TransactionClient;
  return { tx, findFirst, createMany };
}

it("ignores self activity and tester opt-outs before looking up an address", async () => {
  const { tx, findFirst, createMany } = outbox();
  expect(await queueStoreActivity(tx, { ...input, ownerId: input.testerId })).toBe(false);
  expect(await queueStoreActivity(tx, { ...input, notifyByEmail: false })).toBe(false);
  expect(findFirst).not.toHaveBeenCalled();
  expect(createMany).not.toHaveBeenCalled();
});

it("does not schedule a missing, ineligible or internal recipient", async () => {
  const { tx, findFirst, createMany } = outbox();
  findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ email: "wallet@SeekerHub.Local" });
  expect(await queueStoreActivity(tx, input)).toBe(false);
  expect(await queueStoreActivity(tx, { ...input, publisher: false })).toBe(false);
  expect(createMany).not.toHaveBeenCalled();
});

it.each([true, false])("schedules only a new job for the opposite party (publisher=%s)", async publisher => {
  const { tx, findFirst, createMany } = outbox();
  const activity = { ...input, publisher, notifyByEmail: publisher };
  const subjectId = publisher ? input.testerId : input.ownerId;
  expect(await queueStoreActivity(tx, activity)).toBe(true);
  expect(findFirst).toHaveBeenCalledWith({
    where: {
      id: subjectId, isAnonymous: false, emailVerified: true,
      ...(!publisher && { builderProfile: { status: "ACTIVE", feedbackEmails: true } }),
    },
    select: { email: true },
  });
  expect(createMany).toHaveBeenCalledWith({
    data: [{
      kind: publisher ? "STORE_REPLY" : "STORE_FEEDBACK", subjectId, createdAt: input.unreadAt,
      availableAt: expect.any(Date), dedupeKey: expect.any(String),
    }],
    skipDuplicates: true,
  });
  expect(JSON.stringify(createMany.mock.calls)).not.toContain("private@example.test");
  createMany.mockResolvedValueOnce({ count: 0 });
  expect(await queueStoreActivity(tx, activity)).toBe(false);
});
