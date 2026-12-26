import { z } from "zod";
import { userRoute } from "@/lib/api";
import { getAdminUser } from "@/lib/current-user";
import { AppError, found } from "@/lib/errors";
import { prisma } from "@/lib/prisma";

const statusInput = z.object({ parseStatus: z.enum(["ignored", "unparsed"]) });

/** Users may act on their own emails; admins may also act on unrouted ones. */
async function requireEmail(userId: string, id: string) {
  const owners = (await getAdminUser()) ? [{ userId }, { userId: null }] : [{ userId }];
  const email = await prisma.rawEmail.findFirst({
    where: { id, OR: owners },
    include: { transaction: true },
  });
  if (found(email, "email", id).transaction) {
    throw new AppError("This email created a transaction — discard that first.", 409);
  }
}

/** Mark an email ignored (or back to unparsed). */
export const PATCH = userRoute(async ({ userId, id, body }) => {
  await requireEmail(userId, id);
  const data = await body(statusInput);
  return { email: await prisma.rawEmail.update({ where: { id }, data }) };
});

export const DELETE = userRoute(async ({ userId, id }) => {
  await requireEmail(userId, id);
  await prisma.rawEmail.delete({ where: { id } });
});
