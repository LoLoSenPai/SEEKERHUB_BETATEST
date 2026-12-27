import { z } from "zod";
import { needsAccountEmail } from "@/src/lib/workspace";

type Account = { email: string; emailVerified: boolean; isAnonymous?: boolean | null };

export function canReply(user?: Account | null): user is Account {
  return Boolean(user && !user.isAnonymous && user.emailVerified && !needsAccountEmail(user.email)
    && z.email().safeParse(user.email).success);
}
