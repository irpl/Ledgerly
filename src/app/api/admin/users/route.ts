import bcrypt from "bcryptjs";
import { adminRoute } from "@/lib/api";
import { createDefaultCategories } from "@/lib/default-categories";
import { uniqueOr } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { adminCreateUserInput } from "@/lib/validation";

export const POST = adminRoute(async ({ body }) => {
  const { password, ...data } = await body(adminCreateUserInput);
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await uniqueOr(
    "A user with that email already exists.",
    prisma.$transaction(async (tx) => {
      const { id } = await tx.user.create({ data: { ...data, passwordHash } });
      await createDefaultCategories(tx, id);
      return tx.user.findUniqueOrThrow({
        where: { id },
        select: {
          id: true,
          email: true,
          displayName: true,
          role: true,
          createdAt: true,
          _count: { select: { accounts: true, categories: true } },
        },
      });
    })
  );
  return { user };
}, 201);
