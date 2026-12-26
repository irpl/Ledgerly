import { budgetVsActual } from "@/lib/analytics";
import { userRoute } from "@/lib/api";
import { setPeriodBudgetOverride } from "@/lib/budget-history";
import { requireCategory } from "@/lib/categories";
import { budgetPeriod } from "@/lib/page-data";
import { periodBudgetOverrideInput } from "@/lib/validation";

/** Adjust what was budgeted for one category in a past period (null resets it). */
export const PATCH = userRoute(async ({ userId, body }) => {
  const { period, categoryId, budgeted } = await body(periodBudgetOverrideInput);
  await requireCategory(userId, categoryId);
  await setPeriodBudgetOverride(userId, period, categoryId, budgeted);
  // Brings the period's saved snapshot, which the CSV export reads, up to date.
  const { label, start, end } = await budgetPeriod(userId, period);
  await budgetVsActual(userId, label, start, end);
});
