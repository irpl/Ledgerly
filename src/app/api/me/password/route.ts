import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { getUserId } from "@/lib/current-user";
import { ROTATE_SESSIONS, unstable_update } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { changePasswordInput } from "@/lib/validation";

export async function POST(req: NextRequest) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = changePasswordInput.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const valid = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
  if (!valid) {
    return NextResponse.json({ error: "Current password is incorrect." }, { status: 400 });
  }

  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
  // A new password also logs out every other device; this one is re-issued.
  await prisma.user.update({ where: { id: userId }, data: { passwordHash } });
  await unstable_update(ROTATE_SESSIONS);
  return NextResponse.json({ ok: true });
}
