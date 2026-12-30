"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/src/lib/db";
import { AppError } from "@/src/lib/errors";
import { requireAdminSession } from "@/src/lib/session";
import { declineStoreLink } from "./admin";
import { isStoreImportEnabled } from "./enabled";
import { approveStoreLink } from "./links";

const request = z.object({
  projectId: z.tuple([z.cuid()]),
  revision: z.tuple([z.uuidv4()]),
  decision: z.tuple([z.enum(["approve", "decline"])]),
});

export type ReviewState = { error: boolean; message: string };
const failure = (message: string) => ({ error: true, message });
const conflict = "This request changed or is no longer available. Refresh the queue before reviewing it again.";

export async function reviewStoreImport(_previous: ReviewState, form: FormData): Promise<ReviewState> {
  if (!isStoreImportEnabled()) notFound();
  const admin = await requireAdminSession();
  const parsed = request.safeParse({
    projectId: form.getAll("projectId"), revision: form.getAll("revision"), decision: form.getAll("decision"),
  });
  if (!parsed.success) return failure("Invalid review request. Refresh the queue.");
  const { projectId: [projectId], revision: [revision], decision: [decision] } = parsed.data;
  const confirmed = (name: string) => form.getAll(name).length === 1 && form.get(name) === "yes";
  let state: ReviewState;
  try {
    if (decision === "decline") {
      if (!confirmed("confirmDecline")) return failure("Confirm the decline first.");
      await declineStoreLink(admin.session.id, projectId, revision);
      state = { error: false, message: "Store import declined." };
    } else {
      if (!confirmed("mintVerified")) {
        return failure("Confirm the App Collection matches the published Android package first.");
      }
      const pending = await prisma.storeLink.findUnique({
        where: { projectId, revision, status: "PENDING", ownerId: { not: admin.user.id } },
        select: { projectId: true },
      });
      if (!pending) return failure(conflict);
      const result = await approveStoreLink(admin.session.id, projectId, revision);
      if (result.status === "PENDING") {
        state = failure(`The Store version or listing for ${result.packageName} changed. The updated request is still pending, not approved. Check the updated link before approving.`);
      } else {
        state = result.status === "ACTIVE"
          ? { error: false, message: "Store import approved for private feedback only." }
          : failure("Verification changed. The import was suspended, not approved.");
      }
    }
  } catch (error) {
    if (error instanceof AppError && error.code === "STORE_CONFLICT") return failure(conflict);
    if (error instanceof AppError && error.code === "STORE_UNAVAILABLE") {
      return failure("Store verification is unavailable. Try again later.");
    }
    return failure("Could not confirm the decision. Refresh the queue and check your access.");
  }
  revalidatePath("/admin/store-imports");
  return state;
}
