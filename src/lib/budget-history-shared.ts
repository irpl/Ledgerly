// Pure helper for resolving the budget lines that applied in any period.
import type { FrequencyValue, PaymentMethodValue } from "@/lib/budget-shared";

type LineFields = {
  name: string;
  categoryId: string;
  amount: number; // minor units
  frequency: FrequencyValue;
  paymentMethod: PaymentMethodValue;
  fundingAccountId: string | null;
  fundingAccountCurrency: string | null;
  normalizedMonthly: number; // minor units
  active: boolean;
};

/** A line's state from `effectivePeriod` ("YYYY-MM") until its next revision. */
export type BudgetLineRevisionRecord = LineFields & {
  budgetLineId: string;
  effectivePeriod: string;
};
export type CurrentBudgetLineFallback = LineFields & { id: string };
export type EffectiveBudgetLine = LineFields & { budgetLineId: string };

/**
 * Resolve which budget lines were active in `periodLabel` ("YYYY-MM").
 *
 * - For any line with at least one revision, take its latest revision with
 *   `effectivePeriod <= periodLabel`. If none exists, the line did not exist
 *   yet in that period. If that revision has `active: false`, it was paused or
 *   deleted for that period.
 * - Any current `BudgetLine` with zero revisions at all (e.g. a row inserted
 *   directly in a test fixture) falls back to its current state when active.
 */
export function resolveEffectiveBudgetLines(
  revisions: readonly BudgetLineRevisionRecord[],
  currentLines: readonly CurrentBudgetLineFallback[],
  periodLabel: string
): EffectiveBudgetLine[] {
  const latest = new Map<string, BudgetLineRevisionRecord>();
  for (const rev of revisions) {
    const prev = latest.get(rev.budgetLineId);
    if (rev.effectivePeriod <= periodLabel && !(prev && prev.effectivePeriod > rev.effectivePeriod)) {
      latest.set(rev.budgetLineId, rev);
    }
  }
  const revised = new Set(revisions.map((rev) => rev.budgetLineId));
  const unrevised = currentLines
    .filter((line) => !revised.has(line.id))
    .map((line) => ({ ...line, budgetLineId: line.id }));
  return [...latest.values(), ...unrevised]
    .filter((line) => line.active)
    .sort((a, b) => a.name.localeCompare(b.name));
}
