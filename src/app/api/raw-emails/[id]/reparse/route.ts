import { userRoute } from "@/lib/api";
import { reparseEmail } from "@/lib/email-parser";

/** Re-run parser rules against an email (after creating/fixing a rule). */
export const POST = userRoute(async ({ userId, id }) => ({
  outcome: await reparseEmail({ id, userId }),
}));
