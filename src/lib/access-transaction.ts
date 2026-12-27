import { Prisma } from "@prisma/client";
import { prisma } from "@/src/lib/db";
import { isTransactionConflict, isUniqueConstraintError } from "@/src/lib/prisma-errors";

export async function withAccessTransaction<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  isolationLevel: Prisma.TransactionIsolationLevel = Prisma.TransactionIsolationLevel.Serializable,
) {
  // Retry the whole decision: a waiter can have a snapshot from before the lock.
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(work, { isolationLevel });
    } catch (error) {
      if (attempt >= 2 || !(isTransactionConflict(error) || isUniqueConstraintError(error))) throw error;
    }
  }
}
