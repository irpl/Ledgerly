import { NextResponse } from "next/server";
import { getUserId } from "@/lib/current-user";
import { ROTATE_SESSIONS, unstable_update } from "@/lib/auth";

/**
 * DELETE /api/me/sessions — log out every other device. Bumps the user's
 * sessionVersion (invalidating every issued JWT), then re-issues this
 * device's cookie with the new version so the caller stays signed in.
 * MCP bearer tokens are separate and are not affected.
 */
export async function DELETE() {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await unstable_update(ROTATE_SESSIONS);
  return NextResponse.json({ ok: true });
}
