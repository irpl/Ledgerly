// Client-safe pure helpers for resolving effective budget lines at any period.
import type { FrequencyValue, PaymentMethodValue } from "@/lib/budget-shared";

export type BudgetLineRevisionRecord = {
  budgetLineId: string;
  effectivePeriod: string; // "YYYY-MM"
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

export type CurrentBudgetLineFallback = {
  id: string;
  name: string;
  categoryId: string;
  amount: number; // minor units
  frequency: FrequencyValue;
  paymentMethod: PaymentMethodValue;
  fundingAccountId: string;
  fundingAccountCurrency: string;
  normalizedMonthly: number; // minor units
  active: boolean;
};

export type EffectiveBudgetLine = {
  budgetLineId: string;
  name: string;
  categoryId: string;
  amount: number; // minor units
  frequency: FrequencyValue;
  paymentMethod: PaymentMethodValue;
  fundingAccountId: string | null;
  fundingAccountCurrency: string | null;
  normalizedMonthly: number; // minor units
};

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
  const seenLineIds = new Set<string>();
  const latestByLine = new Map<string, BudgetLineRevisionRecord>();

  for (const rev of revisions) {
    seenLineIds.add(rev.budgetLineId);
    if (rev.effectivePeriod > periodLabel) continue;
    const prev = latestByLine.get(rev.budgetLineId);
    if (!prev || rev.effectivePeriod >= prev.effectivePeriod) {
      latestByLine.set(rev.budgetLineId, rev);
    }
  }

  const effective: EffectiveBudgetLine[] = [];
  for (const rev of latestByLine.values()) {
    if (!rev.active) continue;
    effective.push({
      budgetLineId: rev.budgetLineId,
      name: rev.name,
      categoryId: rev.categoryId,
      amount: rev.amount,
      frequency: rev.frequency,
      paymentMethod: rev.paymentMethod,
      fundingAccountId: rev.fundingAccountId,
      fundingAccountCurrency: rev.fundingAccountCurrency,
      normalizedMonthly: rev.normalizedMonthly,
    });
  }

  for (const line of currentLines) {
    if (seenLineIds.has(line.id) || !line.active) continue;
    effective.push({
      budgetLineId: line.id,
      name: line.name,
      categoryId: line.categoryId,
      amount: line.amount,
      frequency: line.frequency,
      paymentMethod: line.paymentMethod,
      fundingAccountId: line.fundingAccountId,
      fundingAccountCurrency: line.fundingAccountCurrency,
      normalizedMonthly: line.normalizedMonthly,
    });
  }

  return effective.sort((a, b) => a.name.localeCompare(b.name));
}
