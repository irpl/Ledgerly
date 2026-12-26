import { userRoute } from "@/lib/api";
import { found } from "@/lib/errors";
import { prisma } from "@/lib/prisma";

/** Revoke a token: deleted outright, so the credential stops working at once. */
export const DELETE = userRoute(async ({ userId, id }) => {
  const { count } = await prisma.apiToken.deleteMany({ where: { id, userId } });
  found(count || null, "token", id);
});
