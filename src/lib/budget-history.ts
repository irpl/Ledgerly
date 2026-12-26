// Server-only budget history: effective-period revisions and past-period overrides.
import type { BudgetLine, BudgetLineRevision, Prisma, PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { normalizedMonthly } from "@/lib/budget-shared";
import { AppError } from "@/lib/errors";
import { REPORTING_CURRENCY } from "@/lib/reporting-currency";
import { MAX_PERIODS_AHEAD, resolveBudgetPeriod, shiftBudgetPeriod } from "@/lib/period";
import {
  resolveEffectiveBudgetLines,
  type EffectiveBudgetLine,
} from "@/lib/budget-history-shared";

type DbClient = PrismaClient | Prisma.TransactionClient;

/** The user's current budget period label ("YYYY-MM"), respecting `budgetStartDay`. */
async function currentBudgetPeriodLabel(db: DbClient, userId: string, ref?: Date): Promise<string> {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { budgetStartDay: true },
  });
  return resolveBudgetPeriod(user.budgetStartDay, ref).label;
}

/** The part of a budget line that a revision keeps. */
export const lineState = (line: BudgetLine | BudgetLineRevision) => ({
  name: line.name,
  categoryId: line.categoryId,
  amount: line.amount,
  frequency: line.frequency,
  paymentMethod: line.paymentMethod,
  fundingAccountId: line.fundingAccountId,
  normalizedMonthly: line.normalizedMonthly,
  active: line.active,
});
type LineState = ReturnType<typeof lineState>;

/**
 * Record a budget line's current state starting at `effectivePeriod` (defaults
 * to the user's current budget period). Earlier periods are left untouched.
 */
export async function recordBudgetLineRevision(
  db: DbClient,
  line: BudgetLine,
  effectivePeriod?: string
): Promise<void> {
  const period = effectivePeriod ?? (await currentBudgetPeriodLabel(db, line.userId));
  const key = { budgetLineId: line.id, effectivePeriod: period };
  const state = { ...lineState(line), scheduled: false };
  // A row dated later (the period anchor was moved) would undo this change next month.
  await db.budgetLineRevision.deleteMany({
    where: { budgetLineId: line.id, effectivePeriod: { gt: period }, scheduled: false },
  });
  await db.budgetLineRevision.upsert({
    where: { budgetLineId_effectivePeriod: key },
    update: state,
    create: { ...key, ...state, userId: line.userId },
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
  line: BudgetLine,
  effectivePeriod?: string
): Promise<void> {
  const period = effectivePeriod ?? (await currentBudgetPeriodLabel(db, line.userId));
  await db.budgetLineRevision.deleteMany({
    where: { budgetLineId: line.id, effectivePeriod: { gte: period } },
  });
  const last = await db.budgetLineRevision.findFirst({
    where: { budgetLineId: line.id },
    orderBy: { effectivePeriod: "desc" },
  });
  if (last) {
    // In the category it last had a budget in, so no other category looks used.
    const end = { categoryId: last.categoryId, normalizedMonthly: 0n, active: false };
    await recordBudgetLineRevision(db, { ...line, ...end }, period);
  }
}

/** What a line will be in a coming period, as scheduled so far. */
async function stateIn(tx: Prisma.TransactionClient, line: BudgetLine, period: string) {
  const change = await tx.budgetLineRevision.findFirst({
    where: { budgetLineId: line.id, scheduled: true, effectivePeriod: { lte: period } },
    orderBy: { effectivePeriod: "desc" },
  });
  return lineState(change ?? line);
}

/**
 * Pass a change to a line on to the changes scheduled after `period`, field by field,
 * up to the first one that sets that field itself. Each of those holds the whole line,
 * so it would otherwise undo this change when its period begins.
 */
export async function carryForward(
  tx: Prisma.TransactionClient,
  budgetLineId: string,
  period: string,
  before: LineState,
  after: LineState
): Promise<void> {
  const rows = await tx.budgetLineRevision.findMany({
    where: { budgetLineId, scheduled: true, effectivePeriod: { gt: period } },
    orderBy: { effectivePeriod: "asc" },
  });
  for (const key of Object.keys(after) as (keyof LineState)[]) {
    for (const row of rows) {
      if (row[key] !== before[key]) break;
      Object.assign(row, { [key]: after[key] });
    }
  }
  for (const row of rows) {
    const monthly = BigInt(normalizedMonthly(Number(row.amount), row.frequency));
    await tx.budgetLineRevision.update({
      where: { id: row.id },
      data: { ...lineState(row), normalizedMonthly: monthly },
    });
  }
}

/** Save a change that starts in a coming period. Until then the line stays as it is. */
export async function scheduleBudgetLineChange(
  tx: Prisma.TransactionClient,
  line: BudgetLine,
  changes: Partial<LineState>,
  period: string
): Promise<void> {
  const current = await currentBudgetPeriodLabel(tx, line.userId);
  if (period <= current || period > shiftBudgetPeriod(current, MAX_PERIODS_AHEAD)) {
    throw new AppError(`Pick one of the next ${MAX_PERIODS_AHEAD} budget periods.`);
  }
  const before = await stateIn(tx, line, period);
  const after = { ...before, ...changes };
  after.normalizedMonthly = BigInt(normalizedMonthly(Number(after.amount), after.frequency));
  const key = { budgetLineId: line.id, effectivePeriod: period };
  const data = { ...after, scheduled: true };
  await tx.budgetLineRevision.upsert({
    where: { budgetLineId_effectivePeriod: key },
    update: data,
    create: { ...key, ...data, userId: line.userId },
  });
  await carryForward(tx, line.id, period, before, after);
}

/** Drop the change scheduled for `period`; later ones stay. */
export async function unscheduleBudgetLineChange(
  tx: Prisma.TransactionClient,
  line: BudgetLine,
  period: string
): Promise<void> {
  const before = await stateIn(tx, line, period);
  const { count } = await tx.budgetLineRevision.deleteMany({
    where: { budgetLineId: line.id, effectivePeriod: period, scheduled: true },
  });
  if (count === 0) throw new AppError("That change was cancelled or has already started.", 409);
  await carryForward(tx, line.id, period, before, await stateIn(tx, line, period));
}

export type PeriodBudget = {
  /** The active lines funded in the asked-for currency. */
  lines: EffectiveBudgetLine[];
  /** Category → budgeted minor units, overrides applied. */
  budgeted: Map<string, number>;
  /** Categories whose amount was set by hand for this period. */
  overridden: Set<string>;
};

/**
 * What was budgeted in each of these periods, in one currency: the lines as they
 * are now for the current period, the lines active at the time (from
 * BudgetLineRevision) for a past one, with manual past-period overrides on top.
 * A coming period has the lines as they are now with the scheduled changes made.
 * Overrides exist only in the reporting currency. Every budget figure in the app
 * comes from here.
 */
export async function budgetsForPeriods(
  userId: string,
  periodLabels: readonly string[],
  currency: string = REPORTING_CURRENCY
): Promise<PeriodBudget[]> {
  const withCurrency = { fundingAccount: { select: { currency: true } } } as const;
  const [thisPeriod, revisions, currentLines, overrides] = await Promise.all([
    currentBudgetPeriodLabel(prisma, userId),
    prisma.budgetLineRevision.findMany({ where: { userId }, include: withCurrency }),
    prisma.budgetLine.findMany({ where: { userId }, include: withCurrency }),
    currency === REPORTING_CURRENCY
      ? prisma.budgetPeriodActual.findMany({
          where: {
            periodLabel: { in: [...periodLabels] },
            category: { userId },
            budgetOverride: { not: null },
          },
        })
      : [],
  ]);
  const plain = <T extends (typeof revisions)[number] | (typeof currentLines)[number]>(line: T) => ({
    ...line,
    amount: Number(line.amount),
    normalizedMonthly: Number(line.normalizedMonthly),
    // Planned in the funding account's currency (the reporting one if that account is gone).
    fundingAccountCurrency: line.fundingAccount?.currency ?? REPORTING_CURRENCY,
  });
  const history = revisions.map(plain);
  const current = currentLines.map(plain);

  return periodLabels.map((label) => {
    // Not from the history: moving the period's start day can make an earlier label
    // the current one, and the latest changes are then recorded under a later label.
    const known =
      label < thisPeriod ? history : history.filter((r) => r.scheduled && r.effectivePeriod <= label);
    const lines = resolveEffectiveBudgetLines(known, current, label).filter(
      (line) => line.fundingAccountCurrency === currency
    );
    const budgeted = new Map<string, number>();
    for (const { categoryId, normalizedMonthly } of lines) {
      budgeted.set(categoryId, (budgeted.get(categoryId) ?? 0) + normalizedMonthly);
    }
    const overridden = new Set<string>();
    for (const row of overrides) {
      // One left from before the start day moved must not stick to the current period.
      if (row.periodLabel !== label || label >= thisPeriod) continue;
      overridden.add(row.categoryId);
      budgeted.set(row.categoryId, Number(row.budgetOverride));
    }
    return { lines, budgeted, overridden };
  });
}

/** Budgeted amount and contributing lines for one category in one period. */
export async function getCategoryBudgetForPeriod(
  userId: string,
  periodLabel: string,
  categoryId: string,
  currency?: string
) {
  const [budget] = await budgetsForPeriods(userId, [periodLabel], currency);
  return {
    budgeted: budget.budgeted.get(categoryId) ?? 0, // minor units
    lines: budget.lines.filter((line) => line.categoryId === categoryId),
    overridden: budget.overridden.has(categoryId),
  };
}

/** Total planned expenses in `currency` across one or more periods. */
export async function plannedExpensesForPeriods(
  userId: string,
  periodLabels: readonly string[],
  currency: string
): Promise<number> {
  const budgets = await budgetsForPeriods(userId, periodLabels, currency);
  return budgets.flatMap((b) => [...b.budgeted.values()]).reduce((sum, amount) => sum + amount, 0);
}

/**
 * Set or clear a manual budgeted-amount override for a past period's category.
 * Refuses the current or future periods (those follow live budget lines).
 */
export async function setPeriodBudgetOverride(
  userId: string,
  periodLabel: string,
  categoryId: string,
  amount: bigint | null,
  ref?: Date
): Promise<void> {
  if (periodLabel >= (await currentBudgetPeriodLabel(prisma, userId, ref))) {
    throw new AppError(
      "Only past periods can be adjusted here. Edit budget lines to change the current period."
    );
  }
  if (amount === null) {
    await prisma.budgetPeriodActual.updateMany({
      where: { periodLabel, categoryId },
      data: { budgetOverride: null },
    });
    return;
  }
  const key = { periodLabel, categoryId };
  await prisma.budgetPeriodActual.upsert({
    where: { periodLabel_categoryId: key },
    update: { budgetOverride: amount, budgeted: amount },
    create: { ...key, budgeted: amount, spent: 0n, budgetOverride: amount },
  });
}
