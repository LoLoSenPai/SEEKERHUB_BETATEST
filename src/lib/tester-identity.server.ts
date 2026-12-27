import { createHash } from "node:crypto";
import { publicTesterName, type TesterDisplay } from "./tester-identity";

// The unique slug survives app renames and is shared by the inbox and access queries.
export function getProjectTesterLabel(projectSlug: string, user: TesterDisplay) {
  const name = publicTesterName(user);
  if (name) return name;

  const digest = createHash("sha256").update(JSON.stringify(["tester", projectSlug, user.id])).digest();
  const code = (digest.readUInt32BE() % 36 ** 6).toString(36).padStart(6, "0").toUpperCase();
  return `Guest · ${code}`;
}
