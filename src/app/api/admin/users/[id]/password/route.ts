import bcrypt from "bcryptjs";
import { adminRoute } from "@/lib/api";
import { ROTATE_SESSIONS, unstable_update } from "@/lib/auth";
import { found } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { adminResetPasswordInput } from "@/lib/validation";

/** Admin sets a user's password (e.g. onboarding or a forgotten password). */
export const POST = adminRoute(async ({ userId: adminId, id, body }) => {
  found(await prisma.user.findUnique({ where: { id } }), "user", id);
  const passwordHash = await bcrypt.hash((await body(adminResetPasswordInput)).password, 12);
  // A reset logs the user out everywhere, API tokens included (e.g. a lost phone).
  // Admins who reset their own password here stay signed in on this device.
  const isSelf = id === adminId;
  await prisma.user.update({
    where: { id },
    data: {
      passwordHash,
      ...(isSelf ? {} : { sessionVersion: { increment: 1 }, apiTokens: { deleteMany: {} } }),
    },
  });
  if (isSelf) await unstable_update(ROTATE_SESSIONS);
});
