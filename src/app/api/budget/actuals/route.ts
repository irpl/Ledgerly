import { userRoute } from "@/lib/api";
import { setPeriodBudgetOverride } from "@/lib/budget-history";
import { requireCategory } from "@/lib/categories";
import { periodBudgetOverrideInput } from "@/lib/validation";

/** Adjust what was budgeted for one category in a past period (null resets it). */
export const PATCH = userRoute(async ({ userId, body }) => {
  const { period, categoryId, budgeted } = await body(periodBudgetOverrideInput);
  await requireCategory(userId, categoryId);
  await setPeriodBudgetOverride(userId, period, categoryId, budgeted);
});
