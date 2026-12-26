import { userRoute } from "@/lib/api";
import { found } from "@/lib/errors";
import { prisma } from "@/lib/prisma";

export const DELETE = userRoute(async ({ userId, id }) => {
  const { count } = await prisma.forwardAddress.deleteMany({ where: { id, userId } });
  found(count || null, "forward address", id);
});
