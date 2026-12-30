import type { Prisma } from "@prisma/client";
import { expect, it, vi } from "vitest";
import { transferAnonymousAccountInTransaction } from "./account-linking";

vi.mock("@/src/lib/db", () => ({ prisma: {} }));

it("unions guest checks by release and task before removing the source checks", async () => {
  const createdAt = new Date("2026-01-01");
  const guestChecks = [
    { releaseId: "a", task: 1, createdAt },
    { releaseId: "b", task: 1, createdAt },
  ];
  const testCheck = {
    findMany: vi.fn().mockResolvedValue(guestChecks),
    createMany: vi.fn(),
    deleteMany: vi.fn(),
  };
  const empty = { findMany: vi.fn().mockResolvedValue([]) };
  const events = { updateMany: vi.fn() };
  const tx = {
    $queryRaw: vi.fn(),
    user: { findUnique: vi.fn().mockResolvedValueOnce({ isAnonymous: true, accounts: [] }).mockResolvedValueOnce({ id: "target" }) },
    inviteClaim: empty, testerMembership: empty, testerAccess: empty, betaEnrollment: empty, wallet: empty, testCheck,
    feedbackReport: events, storeThread: events, downloadEvent: events, releaseViewEvent: events, deviceProfile: events,
    walletChallenge: { deleteMany: vi.fn() }, auditLog: { create: vi.fn() },
  };

  await transferAnonymousAccountInTransaction(tx as unknown as Prisma.TransactionClient, "guest", "target");
  expect(testCheck.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "guest" } }));
  expect(testCheck.createMany).toHaveBeenCalledWith({
    data: guestChecks.map(check => ({ ...check, userId: "target" })),
    skipDuplicates: true,
  });
  expect(testCheck.createMany).toHaveBeenCalledBefore(testCheck.deleteMany);
  expect(testCheck.deleteMany).toHaveBeenCalledWith({ where: { userId: "guest" } });
});
