import { z } from "zod";
import { adminRoute } from "@/lib/api";
import { reparseEmail } from "@/lib/email-parser";
import { found } from "@/lib/errors";
import { prisma } from "@/lib/prisma";

const assignInput = z.object({ userId: z.string().min(1) });

/** Assign an unrouted email to a user, then run that user's parser rules. */
export const POST = adminRoute(async ({ id, body }) => {
  const { userId } = await body(assignInput);
  found(await prisma.user.findUnique({ where: { id: userId } }), "user", userId);
  return { ok: true, outcome: await reparseEmail({ id, userId: null }, userId) };
});
