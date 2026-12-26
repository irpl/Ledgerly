// Server-only: the user's own profile, from Settings and MCP alike.
import type { z } from "zod";
import { uniqueOr } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import type { profileInput } from "@/lib/validation";

export function updateProfile(userId: string, data: z.output<typeof profileInput>) {
  return uniqueOr(
    "That email is already in use.",
    prisma.user.update({
      where: { id: userId },
      data,
      select: { id: true, email: true, displayName: true, budgetStartDay: true },
    })
  );
}
