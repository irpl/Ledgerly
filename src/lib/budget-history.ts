// Server-only budget history: effective-period revisions and past-period overrides.
import type { BudgetFrequency, PaymentMethod, Prisma, PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { parseBudgetPeriodLabel, resolveBudgetPeriod, shiftBudgetPeriod } from "@/lib/period";
import { resyncLoanCategories } from "@/lib/loan-links";
import {
  normalizedMonthly,
  type FrequencyValue,
  type PaymentMethodValue,
} from "@/lib/budget-shared";
import {
  resolveEffectiveBudgetLines,
  type BudgetLineRevisionRecord,
  type CurrentBudgetLineFallback,
  type EffectiveBudgetLine,
} from "@/lib/budget-history-shared";

type DbClient = PrismaClient | Prisma.TransactionClient;

type LineSnapshotFields = {
  id: string;
  userId: string;
  name: string;
  categoryId: string;
  amount: bigint;
  frequency: BudgetFrequency;
  paymentMethod: PaymentMethod;
  fundingAccountId: string;
  normalizedMonthly: bigint;
  active: boolean;
};

/** The user's current budget period label ("YYYY-MM"), respecting `budgetStartDay`. */
export async function currentBudgetPeriodLabel(
  db: DbClient,
  userId: string,
  ref: Date = new Date()
): Promise<string> {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { budgetStartDay: true },
  });
  return resolveBudgetPeriod(user.budgetStartDay, ref).label;
}

/**
 * Record a budget line's current state starting at `effectivePeriod` (defaults
 * to the user's current budget period). Earlier periods are left untouched.
 */
export async function recordBudgetLineRevision(
  db: DbClient,
  line: LineSnapshotFields,
  effectivePeriod?: string
): Promise<void> {
  const period = effectivePeriod ?? (await currentBudgetPeriodLabel(db, line.userId));
  await db.budgetLineRevision.upsert({
    where: {
      budgetLineId_effectivePeriod: {
        budgetLineId: line.id,
        effectivePeriod: period,
      },
    },
    update: {
      name: line.name,
      categoryId: line.categoryId,
      amount: line.amount,
      frequency: line.frequency,
      paymentMethod: line.paymentMethod,
      fundingAccountId: line.fundingAccountId,
      normalizedMonthly: line.normalizedMonthly,
      active: line.active,
    },
    create: {
      userId: line.userId,
      budgetLineId: line.id,
      effectivePeriod: period,
      name: line.name,
      categoryId: line.categoryId,
      amount: line.amount,
      frequency: line.frequency,
      paymentMethod: line.paymentMethod,
      fundingAccountId: line.fundingAccountId,
      normalizedMonthly: line.normalizedMonthly,
      active: line.active,
    },
  });
}

/**
 * Record deletion of a budget line starting at `effectivePeriod`.
 * - If the line existed in earlier periods, write an inactive tombstone at
 *   `effectivePeriod` so past periods keep their history and current/future
 *   periods see 0.
 * - If it was created and deleted in the same period (no earlier revisions),
 *   remove its revisions completely.
 */
export async function recordBudgetLineDeletion(
  db: DbClient,
  existing: LineSnapshotFields,
  effectivePeriod?: string
): Promise<void> {
  const period = effectivePeriod ?? (await currentBudgetPeriodLabel(db, existing.userId));
  const earlier = await db.budgetLineRevision.findFirst({
    where: {
      budgetLineId: existing.id,
      effectivePeriod: { lt: period },
    },
    select: { id: true },
  });

  if (!earlier) {
    await db.budgetLineRevision.deleteMany({
      where: { budgetLineId: existing.id },
    });
    return;
  }

  await db.budgetLineRevision.deleteMany({
    where: {
      budgetLineId: existing.id,
      effectivePeriod: { gt: period },
    },
  });

  await db.budgetLineRevision.upsert({
    where: {
      budgetLineId_effectivePeriod: {
        budgetLineId: existing.id,
        effectivePeriod: period,
      },
    },
    update: {
      name: existing.name,
      categoryId: existing.categoryId,
      amount: existing.amount,
      frequency: existing.frequency,
      paymentMethod: existing.paymentMethod,
      fundingAccountId: existing.fundingAccountId,
      normalizedMonthly: 0n,
      active: false,
    },
    create: {
      userId: existing.userId,
      budgetLineId: existing.id,
      effectivePeriod: period,
      name: existing.name,
      categoryId: existing.categoryId,
      amount: existing.amount,
      frequency: existing.frequency,
      paymentMethod: existing.paymentMethod,
      fundingAccountId: existing.fundingAccountId,
      normalizedMonthly: 0n,
      active: false,
    },
  });
}

/** How many periods ahead a budget change can be scheduled. */
export const MAX_PERIODS_AHEAD = 12;

/** Error message when `period` is not a coming period that can be scheduled, else null. */
export async function schedulePeriodError(userId: string, period: string): Promise<string | null> {
  const current = await currentBudgetPeriodLabel(prisma, userId);
  return period > current && period <= shiftBudgetPeriod(current, MAX_PERIODS_AHEAD)
    ? null
    : `Pick one of the next ${MAX_PERIODS_AHEAD} budget periods.`;
}

/**
 * Save a change that starts in a coming period. The line itself stays as it is
 * until then; `applyScheduledBudgetChanges` updates it once the period begins.
 */
export async function scheduleBudgetLineChange(
  db: DbClient,
  existing: LineSnapshotFields,
  changes: Partial<Omit<LineSnapshotFields, "id" | "userId" | "normalizedMonthly">>,
  period: string
): Promise<void> {
  const current = await currentBudgetPeriodLabel(db, existing.userId);
  const latestUpTo = (label: string) =>
    db.budgetLineRevision.findFirst({
      where: { budgetLineId: existing.id, effectivePeriod: { lte: label } },
      orderBy: { effectivePeriod: "desc" },
    });
  // Without a revision for today, a future one would make the line vanish until then.
  if (!(await latestUpTo(current))) await recordBudgetLineRevision(db, existing, current);
  const base = (await latestUpTo(period))!;
  const next = {
    name: changes.name ?? base.name,
    categoryId: changes.categoryId ?? base.categoryId,
    amount: changes.amount ?? base.amount,
    frequency: changes.frequency ?? base.frequency,
    paymentMethod: changes.paymentMethod ?? base.paymentMethod,
    fundingAccountId:
      changes.fundingAccountId ?? base.fundingAccountId ?? existing.fundingAccountId,
    active: changes.active ?? base.active,
  };
  await recordBudgetLineRevision(
    db,
    {
      id: existing.id,
      userId: existing.userId,
      ...next,
      normalizedMonthly: BigInt(normalizedMonthly(Number(next.amount), next.frequency)),
    },
    period
  );
}

/**
 * Bring budget lines up to date with scheduled changes whose period has begun.
 * A scheduled revision is one written before its own period started; any later
 * edit writes a newer revision (or updates that one), so re-running is harmless.
 */
export async function applyScheduledBudgetChanges(
  userId: string,
  budgetStartDay: number,
  ref: Date = new Date()
): Promise<void> {
  const current = resolveBudgetPeriod(budgetStartDay, ref).label;
  const latest = await prisma.budgetLineRevision.findMany({
    where: { userId, effectivePeriod: { lte: current } },
    orderBy: [{ budgetLineId: "asc" }, { effectivePeriod: "desc" }],
    distinct: ["budgetLineId"],
  });
  const due = latest.filter(
    (r) => r.createdAt < parseBudgetPeriodLabel(r.effectivePeriod, budgetStartDay)!.start
  );
  if (due.length === 0) return;
  const lines = await prisma.budgetLine.findMany({
    where: { userId, id: { in: due.map((r) => r.budgetLineId) } },
  });
  for (const line of lines) {
    const r = due.find((d) => d.budgetLineId === line.id)!;
    const data = {
      name: r.name,
      categoryId: r.categoryId,
      amount: r.amount,
      frequency: r.frequency,
      paymentMethod: r.paymentMethod,
      fundingAccountId: r.fundingAccountId ?? line.fundingAccountId,
      normalizedMonthly: r.normalizedMonthly,
      active: r.active,
    };
    if (Object.entries(data).every(([k, v]) => line[k as keyof typeof data] === v)) continue;
    await prisma.budgetLine.update({ where: { id: line.id }, data });
    if (line.loanAccountId) await resyncLoanCategories(userId, [line.categoryId, r.categoryId]);
  }
}

async function loadUserBudgetHistoryInputs(userId: string): Promise<{
  revisions: BudgetLineRevisionRecord[];
  currentLines: CurrentBudgetLineFallback[];
}> {
  const [revRows, lineRows] = await Promise.all([
    prisma.budgetLineRevision.findMany({
      where: { userId },
      include: { fundingAccount: { select: { currency: true } } },
      orderBy: [{ effectivePeriod: "asc" }, { id: "asc" }],
    }),
    prisma.budgetLine.findMany({
      where: { userId },
      include: { fundingAccount: { select: { currency: true } } },
    }),
  ]);

  return {
    revisions: revRows.map((r) => ({
      budgetLineId: r.budgetLineId,
      effectivePeriod: r.effectivePeriod,
      name: r.name,
      categoryId: r.categoryId,
      amount: Number(r.amount),
      frequency: r.frequency as FrequencyValue,
      paymentMethod: r.paymentMethod as PaymentMethodValue,
      fundingAccountId: r.fundingAccountId,
      fundingAccountCurrency: r.fundingAccount?.currency ?? null,
      normalizedMonthly: Number(r.normalizedMonthly),
      active: r.active,
    })),
    currentLines: lineRows.map((l) => ({
      id: l.id,
      name: l.name,
      categoryId: l.categoryId,
      amount: Number(l.amount),
      frequency: l.frequency as FrequencyValue,
      paymentMethod: l.paymentMethod as PaymentMethodValue,
      fundingAccountId: l.fundingAccountId,
      fundingAccountCurrency: l.fundingAccount.currency,
      normalizedMonthly: Number(l.normalizedMonthly),
      active: l.active,
    })),
  };
}

/** Active budget lines that applied during `periodLabel` ("YYYY-MM"). */
export async function getBudgetLinesForPeriod(
  userId: string,
  periodLabel: string
): Promise<EffectiveBudgetLine[]> {
  const { revisions, currentLines } = await loadUserBudgetHistoryInputs(userId);
  return resolveEffectiveBudgetLines(revisions, currentLines, periodLabel);
}

export type CategoryPeriodBudget = {
  budgeted: number; // minor units
  lines: EffectiveBudgetLine[];
  overridden: boolean;
};

/**
 * Budgeted amount and contributing lines for one category in one period.
 * Uses the exact same rules as `budgetVsActual` (revisions + optional manual override).
 */
export async function getCategoryBudgetForPeriod(
  userId: string,
  periodLabel: string,
  categoryId: string
): Promise<CategoryPeriodBudget> {
  const [allLines, overrideRow] = await Promise.all([
    getBudgetLinesForPeriod(userId, periodLabel),
    prisma.budgetPeriodActual.findUnique({
      where: { periodLabel_categoryId: { periodLabel, categoryId } },
      select: { budgetOverride: true },
    }),
  ]);
  const lines = allLines.filter((l) => l.categoryId === categoryId);
  if (overrideRow && overrideRow.budgetOverride !== null) {
    return {
      budgeted: Number(overrideRow.budgetOverride),
      lines,
      overridden: true,
    };
  }
  return {
    budgeted: lines.reduce((sum, l) => sum + l.normalizedMonthly, 0),
    lines,
    overridden: false,
  };
}

/**
 * Total planned expenses in `currency` across one or more period labels,
 * respecting historical line revisions and manual past-period overrides.
 */
export async function plannedExpensesForPeriods(
  userId: string,
  periodLabels: readonly string[],
  currency: string,
  reportingCurrency: string
): Promise<number> {
  if (periodLabels.length === 0) return 0;
  const [{ revisions, currentLines }, overrideRows] = await Promise.all([
    loadUserBudgetHistoryInputs(userId),
    currency === reportingCurrency
      ? prisma.budgetPeriodActual.findMany({
          where: {
            periodLabel: { in: [...periodLabels] },
            category: { userId },
            budgetOverride: { not: null },
          },
          select: { periodLabel: true, categoryId: true, budgetOverride: true },
        })
      : Promise.resolve([]),
  ]);

  const overridesByPeriod = new Map<string, Map<string, number>>();
  for (const row of overrideRows) {
    if (row.budgetOverride === null) continue;
    let catMap = overridesByPeriod.get(row.periodLabel);
    if (!catMap) {
      catMap = new Map();
      overridesByPeriod.set(row.periodLabel, catMap);
    }
    catMap.set(row.categoryId, Number(row.budgetOverride));
  }

  let total = 0;
  for (const label of periodLabels) {
    const lines = resolveEffectiveBudgetLines(revisions, currentLines, label);
    const byCategory = new Map<string, number>();
    for (const line of lines) {
      const lineCurrency = line.fundingAccountCurrency ?? reportingCurrency;
      if (lineCurrency !== currency) continue;
      byCategory.set(
        line.categoryId,
        (byCategory.get(line.categoryId) ?? 0) + line.normalizedMonthly
      );
    }
    const overrides = overridesByPeriod.get(label);
    if (overrides) {
      for (const [catId, amount] of overrides) {
        if (amount === 0) byCategory.delete(catId);
        else byCategory.set(catId, amount);
      }
    }
    for (const amount of byCategory.values()) total += amount;
  }
  return total;
}

/**
 * Set or clear a manual budgeted-amount override for a past period's category.
 * Rejects the current or future periods (those follow live budget lines).
 */
export async function setPeriodBudgetOverride(
  userId: string,
  periodLabel: string,
  categoryId: string,
  amountMinor: number | null,
  ref: Date = new Date()
): Promise<{ ok: true } | { ok: false; error: string }> {
  const currentLabel = await currentBudgetPeriodLabel(prisma, userId, ref);
  if (periodLabel >= currentLabel) {
    return {
      ok: false,
      error: "Only past periods can be adjusted here. Edit budget lines to change the current period.",
    };
  }

  if (amountMinor === null) {
    await prisma.budgetPeriodActual.updateMany({
      where: { periodLabel, categoryId },
      data: { budgetOverride: null },
    });
    return { ok: true };
  }

  if (!Number.isInteger(amountMinor) || amountMinor < 0) {
    return { ok: false, error: "Budgeted amount must be zero or positive." };
  }

  const amount = BigInt(amountMinor);
  await prisma.budgetPeriodActual.upsert({
    where: { periodLabel_categoryId: { periodLabel, categoryId } },
    update: { budgetOverride: amount, budgeted: amount },
    create: {
      periodLabel,
      categoryId,
      budgeted: amount,
      spent: 0n,
      budgetOverride: amount,
    },
  });
  return { ok: true };
}
