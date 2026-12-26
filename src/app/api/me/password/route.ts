import bcrypt from "bcryptjs";
import { userRoute } from "@/lib/api";
import { ROTATE_SESSIONS, unstable_update } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { changePasswordInput } from "@/lib/validation";

export const POST = userRoute(async ({ userId, body }) => {
  const { currentPassword, newPassword } = await body(changePasswordInput);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new AppError("Current password is incorrect.");
  }
  const passwordHash = await bcrypt.hash(newPassword, 12);
  // A new password also logs out every other device; this one is re-issued.
  await prisma.user.update({ where: { id: userId }, data: { passwordHash } });
  await unstable_update(ROTATE_SESSIONS);
});
