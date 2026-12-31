"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { changeTrash, moveToTrash, type TrashRef, TrashChanged } from "./trash";
import { prisma } from "@/src/lib/db";
import { createProject, updateProjectProfile } from "./profile-mutations";
import { requireBuilderSession } from "@/src/lib/session";
import { projectInputSchema } from "@/src/lib/validation";

function asOptionalString(value: FormDataEntryValue | null) {
  if (typeof value !== "string") return "";
  return value.trim();
}

function parseProfile(formData: FormData) {
  return projectInputSchema.parse({
    name: formData.get("name"),
    publisherName: formData.has("publisherName") ? asOptionalString(formData.get("publisherName")) : undefined,
    description: asOptionalString(formData.get("description")),
  });
}

export async function createProjectAction(formData: FormData) {
  const session = await requireBuilderSession();
  const project = await createProject(session.user.id, parseProfile(formData));
  return { redirectTo: `/builder/apps/${project.slug}` };
}

export async function updateProjectAction(formData: FormData) {
  const session = await requireBuilderSession();
  const projectId = String(formData.get("projectId"));
  const slug = await updateProjectProfile(session.user.id, projectId, parseProfile(formData));
  revalidatePath(`/builder/apps/${slug}`, "layout");
}

export async function deleteProjectAction(formData: FormData) {
  const session = await requireBuilderSession();
  const projectId = String(formData.get("projectId"));
  const confirmation = asOptionalString(formData.get("confirmation"));

  const project = await prisma.appProject.findFirst({
    where: { id: projectId, deletedAt: null },
    select: {
      id: true,
      slug: true,
      name: true,
      ownerId: true,
    },
  });

  if (!project || project.ownerId !== session.user.id) {
    throw new Error("Project not found.");
  }

  if (confirmation !== project.name) {
    redirect(`/builder/apps/${project.slug}/profile?deleteError=confirmation`);
  }

  await moveToTrash(session.user.id, project.id, undefined, confirmation);
  revalidatePath("/builder");
  redirect("/builder");
}

export async function changeTrashAction(refs: TrashRef[], action: "restore" | "purge", confirmation: string) {
  const session = await requireBuilderSession();
  if (action !== "restore" && (action !== "purge" || confirmation !== "DELETE")) {
    return { error: "Confirm permanent deletion first." };
  }
  try {
    await changeTrash(session.user.id, refs, action);
  } catch (error) {
    if (error instanceof TrashChanged) return { error: "Trash has changed. Refresh and review the items again." };
    return { error: "Could not update trash. Refresh to check the latest status." };
  }
  revalidatePath("/builder/trash");
  revalidatePath("/builder");
  return { error: null };
}
