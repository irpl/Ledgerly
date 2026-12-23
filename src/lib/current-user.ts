// Server-only: session → user id helpers. Every data query must be scoped
// through one of these (or ownership-checked by id before acting).
import { cache } from "react";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { applyScheduledBudgetChanges } from "@/lib/budget-history";

/**
 * API routes: current user id, or null (the route responds 401 itself).
 * The JWT alone is not enough: its user must still exist and its session
 * version must match, so "Log out other devices" takes effect at once.
 */
export const getUserId = cache(async (): Promise<string | null> => {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { sessionVersion: true, budgetStartDay: true },
  });
  if (!user || user.sessionVersion !== (session.sessionVersion ?? 0)) return null;
  // Every page and route passes through here, so no reader sees last period's budget.
  await applyScheduledBudgetChanges(userId, user.budgetStartDay).catch((e) =>
    console.error("Applying scheduled budget changes failed", e)
  );
  return userId;
});

/**
 * Server-component pages: current user id, or end the session. A revoked JWT
 * still passes the proxy (it can't reach the database), so redirecting to
 * /login would bounce straight back; /session-ended clears the cookie first.
 */
export async function requireUserId(): Promise<string> {
  const userId = await getUserId();
  if (!userId) redirect("/session-ended");
  return userId;
}

/**
 * Admin APIs: fresh database role check — the JWT's role claim is a UI hint
 * and may be stale (e.g. a demoted user with an old token).
 */
export async function getAdminUser(): Promise<{ id: string } | null> {
  const userId = await getUserId();
  if (!userId) return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  return user?.role === "admin" ? { id: userId } : null;
}
