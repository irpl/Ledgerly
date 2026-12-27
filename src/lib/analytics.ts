// Server-only dashboard analytics. Transfers (transferGroupId != null) are
// excluded from all income/expense rollups per §3.2, and currencies are never
// added together: every rollup is keyed by account currency.
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { localDate } from "@/lib/dates";
import {
  monthLabel,
  parseBudgetPeriodLabel,
  resolveBudgetPeriod,
  shiftBudgetPeriod,
} from "@/lib/period";
import { budgetsForPeriods } from "@/lib/budget-history";
import { budgetStartDay } from "@/lib/page-data";
import { REPORTING_CURRENCY } from "@/lib/reporting-currency";
import { transactionWhere } from "@/lib/transaction-search";

/** Confirmed, non-transfer transactions in the range, grouped by account currency. */
async function flowsByCurrency(
  userId: string,
  occurredAt: Prisma.DateTimeFilter,
  accountId?: string
) {
  const rows = await prisma.transaction.findMany({
    where: {
      account: { userId },
      accountId,
      status: "confirmed",
      transferGroupId: null,
      occurredAt,
    },
    select: {
      amount: true,
      occurredAt: true,
      categoryId: true,
      category: { select: { name: true, kind: true } },
      account: { select: { currency: true } },
    },
  });
  const flows = rows.map((row) => ({ ...row, amount: Number(row.amount) }));
  return Map.groupBy(flows, (flow) => flow.account.currency);
}

/** Positive minor units. */
export type IncomeExpenseTotals = { income: number; expense: number };

type Flow = { amount: number; category: { kind: string } | null };

/** A refund, or a friend paying their share, lowers its expense category. */
const isSpending = (flow: Flow) => flow.amount < 0 || flow.category?.kind === "expense";

function totalsOf(flows: Flow[]): IncomeExpenseTotals {
  const totals = { income: 0, expense: 0 };
  for (const flow of flows) {
    if (isSpending(flow)) totals.expense -= flow.amount;
    else totals.income += flow.amount;
  }
  return totals;
}

const mapValues = <T, R>(map: Map<string, T>, change: (value: T) => R): Map<string, R> =>
  new Map([...map].map(([key, value]) => [key, change(value)]));

/** Period totals per currency. */
export async function periodTotals(userId: string, start: Date, end: Date, accountId?: string) {
  return mapValues(await flowsByCurrency(userId, { gte: start, lt: end }, accountId), totalsOf);
}

export type MonthlyIncomeExpense = IncomeExpenseTotals & { month: string }; // "2026-07"

/** Income vs expense per month for the last `months` months, every month present. */
export async function monthlyIncomeExpense(
  userId: string,
  months: number,
  accountId?: string
): Promise<Map<string, MonthlyIncomeExpense[]>> {
  const now = new Date();
  const starts = Array.from(
    { length: months },
    (_, i) => new Date(now.getFullYear(), now.getMonth() - (months - 1) + i, 1)
  );
  return mapValues(await flowsByCurrency(userId, { gte: starts[0] }, accountId), (flows) => {
    const byMonth = Map.groupBy(flows, (flow) => monthLabel(flow.occurredAt));
    return starts.map(monthLabel).map((month) => ({ month, ...totalsOf(byMonth.get(month) ?? []) }));
  });
}

export type CategorySpend = {
  categoryId: string | null;
  name: string;
  /** null when uncategorised. */
  kind: string | null;
  spent: number; // minor units, positive
};

/** Spending per category in [start, end), less money back, biggest first. */
export async function categorySpend(
  userId: string,
  start: Date,
  end: Date,
  accountId?: string
): Promise<Map<string, CategorySpend[]>> {
  const flows = await flowsByCurrency(userId, { gte: start, lt: end }, accountId);
  const spending = mapValues(flows, (own) =>
    [...Map.groupBy(own.filter(isSpending), (flow) => flow.categoryId)]
      .map(([categoryId, group]) => ({
        categoryId,
        name: group[0].category?.name ?? "Uncategorized",
        kind: group[0].category?.kind ?? null,
        spent: totalsOf(group).expense,
      }))
      .filter((category) => category.spent > 0)
      .sort((a, b) => b.spent - a.spent)
  );
  return new Map([...spending].filter(([, categories]) => categories.length > 0));
}

export type BalancePoint = { date: string; balance: number };

/**
 * Daily running balance for an account over the last `days` days (all
 * confirmed txns count). Not user-scoped: callers must have already verified
 * the account belongs to the current user.
 */
export async function runningBalance(accountId: string, days: number): Promise<BalancePoint[]> {
  const account = await prisma.account.findUniqueOrThrow({
    where: { id: accountId },
    select: { currentBalance: true },
  });
  const now = new Date();
  const dayAt = (ago: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago);
  const rows = await prisma.transaction.findMany({
    where: { accountId, status: "confirmed", occurredAt: { gte: dayAt(days - 1) } },
    select: { amount: true, occurredAt: true },
  });
  const byDay = Map.groupBy(rows, (row) => localDate(row.occurredAt));

  // Walk backwards from the cached balance, first undoing anything dated after today.
  const points: BalancePoint[] = [];
  let balance = Number(account.currentBalance);
  for (const [day, later] of byDay) {
    if (day > localDate(now)) for (const row of later) balance -= Number(row.amount);
  }
  for (let ago = 0; ago < days; ago++) {
    const date = localDate(dayAt(ago));
    points.unshift({ date, balance });
    for (const row of byDay.get(date) ?? []) balance -= Number(row.amount);
  }
  return points;
}

export type BudgetActualRow = {
  categoryId: string;
  name: string;
  budgeted: number; // minor units
  spent: number; // minor units, positive
  /** True when `budgeted` comes from a manual past-period override rather than line revisions. */
  overridden?: boolean;
};

/**
 * Budget vs actual by category for one period (§ Table 3-1), in one currency:
 * - budgeted = see budgetsForPeriods.
 * - spent = Σ confirmed non-transfer expenses in [start, end) on accounts in `currency`,
 *   less money back in the same category, never below zero.
 */
export async function budgetVsActual(
  userId: string,
  periodLabel: string,
  start: Date,
  end: Date,
  currency: string = REPORTING_CURRENCY
): Promise<BudgetActualRow[]> {
  const [[{ budgeted, overridden }], spending] = await Promise.all([
    budgetsForPeriods(userId, [periodLabel], currency),
    prisma.transaction.groupBy({
      by: ["categoryId"],
      where: {
        ...transactionWhere(userId, {
          currency,
          spending: true,
          status: "confirmed",
          excludeTransfers: true,
          from: start,
          to: end,
        }),
        categoryId: { not: null },
      },
      _sum: { amount: true },
    }),
  ]);
  const spent = new Map(
    spending.map((row) => [row.categoryId!, Math.max(0, -Number(row._sum.amount))])
  );
  const ids = [...budgeted.keys(), ...spent.keys()];
  const categories = await prisma.category.findMany({
    where: { userId, id: { in: ids } },
    select: { id: true, name: true },
  });
  return categories
    .map(({ id, name }) => ({
      categoryId: id,
      name,
      budgeted: budgeted.get(id) ?? 0,
      spent: spent.get(id) ?? 0,
      overridden: overridden.has(id),
    }))
    .sort((a, b) => b.budgeted - a.budgeted || b.spent - a.spent || a.name.localeCompare(b.name));
}

/** Budget vs actual for every period so far, oldest first: what /budget shows for each. */
export async function budgetVsActualHistory(userId: string) {
  const startDay = await budgetStartDay(userId);
  const [spent, planned, adjusted] = await Promise.all([
    prisma.transaction.aggregate({ where: { account: { userId } }, _min: { occurredAt: true } }),
    prisma.budgetLineRevision.aggregate({ where: { userId }, _min: { effectivePeriod: true } }),
    prisma.budgetPeriodActual.aggregate({
      where: { category: { userId }, budgetOverride: { not: null } },
      _min: { periodLabel: true },
    }),
  ]);
  const current = resolveBudgetPeriod(startDay).label;
  const [first] = [
    current,
    spent._min.occurredAt && resolveBudgetPeriod(startDay, spent._min.occurredAt).label,
    planned._min.effectivePeriod,
    adjusted._min.periodLabel,
  ]
    .filter((label) => label !== null)
    .sort();
  const history = [];
  for (let label = first; label <= current; label = shiftBudgetPeriod(label, 1)) {
    const { start, end } = parseBudgetPeriodLabel(label, startDay)!;
    const rows = await budgetVsActual(userId, label, start, end);
    history.push(...rows.map((row) => ({ ...row, periodLabel: label })));
  }
  return history;
}
