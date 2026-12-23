import { NextRequest, NextResponse } from "next/server";
import { getUserId } from "@/lib/current-user";
import { prisma } from "@/lib/prisma";
import { currentBudgetPeriodLabel } from "@/lib/budget-history";

type Params = { params: Promise<{ id: string; period: string }> };

/** Cancel a change scheduled for a coming budget period. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, period } = await params;
  // Only future periods: history must never be removable here.
  if (period <= (await currentBudgetPeriodLabel(prisma, userId))) {
    return NextResponse.json({ error: "That change has already taken effect." }, { status: 409 });
  }
  const { count } = await prisma.budgetLineRevision.deleteMany({
    where: { userId, budgetLineId: id, effectivePeriod: period },
  });
  if (count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
