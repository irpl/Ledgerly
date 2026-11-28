import { NextRequest, NextResponse } from "next/server";
import { getUserId } from "@/lib/current-user";
import { prisma } from "@/lib/prisma";
import { budgetVsActual } from "@/lib/analytics";
import { parseBudgetPeriodLabel, resolveBudgetPeriod } from "@/lib/period";
import { periodBudgetOverrideInput } from "@/lib/validation";
import { ownsCategory } from "@/lib/ownership";
import { majorToMinor } from "@/lib/money";
import { setPeriodBudgetOverride } from "@/lib/budget-history";

export async function GET(req: NextRequest) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Period bounds follow the user's own anchor day, not the calendar month.
  const { budgetStartDay } = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { budgetStartDay: true },
  });

  const currentPeriod = resolveBudgetPeriod(budgetStartDay);
  const raw = req.nextUrl.searchParams.get("period");
  const period = raw
    ? parseBudgetPeriodLabel(raw, budgetStartDay)
    : currentPeriod;
  if (!period) {
    return NextResponse.json({ error: "period must be YYYY-MM" }, { status: 400 });
  }
  const rows = await budgetVsActual(userId, period.label, period.start, period.end);
  return NextResponse.json({
    period: period.label,
    isPast: period.label < currentPeriod.label,
    start: period.start.toISOString(),
    end: period.end.toISOString(),
    rows,
  });
}

export async function PATCH(req: NextRequest) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = periodBudgetOverrideInput.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid input", issues: parsed.error.issues },
      { status: 400 }
    );
  }
  const { period: rawPeriod, categoryId, budgeted } = parsed.data;
  if (!(await ownsCategory(userId, categoryId))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { budgetStartDay } = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { budgetStartDay: true },
  });
  const period = parseBudgetPeriodLabel(rawPeriod, budgetStartDay);
  if (!period) {
    return NextResponse.json({ error: "period must be YYYY-MM" }, { status: 400 });
  }

  const outcome = await setPeriodBudgetOverride(
    userId,
    period.label,
    categoryId,
    budgeted === null ? null : majorToMinor(budgeted)
  );
  if (!outcome.ok) {
    return NextResponse.json({ error: outcome.error }, { status: 400 });
  }

  const rows = await budgetVsActual(userId, period.label, period.start, period.end);
  return NextResponse.json({
    period: period.label,
    isPast: true,
    start: period.start.toISOString(),
    end: period.end.toISOString(),
    rows,
  });
}
