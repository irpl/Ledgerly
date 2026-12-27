import Link from "next/link";
import { Lock } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { BUDGET_LINE_INCLUDE, listIncomePlan, toBudgetLineDTO } from "@/lib/budget";
import { formatMoney, amountClass } from "@/lib/money";
import { budgetVsActual } from "@/lib/analytics";
import { REPORTING_CURRENCY } from "@/lib/reporting-currency";
import { transactionTotals, transactionWhere } from "@/lib/transaction-search";
import { requireUserId } from "@/lib/current-user";
import { localDate } from "@/lib/dates";
import {
  MAX_PERIODS_AHEAD,
  formatBudgetPeriod,
  parseBudgetPeriodLabel,
  shiftBudgetPeriod,
} from "@/lib/period";
import { budgetPeriod, loadAccounts, loadCategories, spendingQuery } from "@/lib/page-data";
import { BudgetActualTable } from "@/components/budget-actual-table";
import { BudgetLines } from "@/components/budget-lines";
import { IncomePlan } from "@/components/income-plan";
import { PeriodNav } from "@/components/period-nav";
import { Page, Stat } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Budget" };

/**
 * Budget vs actual for one period, a comparison per currency: figures in
 * different currencies never add up.
 */
async function compare(userId: string, period: { label: string; start: Date; end: Date }) {
  const [others, uncategorised] = await Promise.all([
    prisma.account.findMany({
      where: { userId, currency: { not: REPORTING_CURRENCY } },
      distinct: ["currency"],
      orderBy: { currency: "asc" },
      select: { currency: true },
    }),
    transactionTotals(
      transactionWhere(userId, {
        categoryId: null,
        direction: "out",
        status: "confirmed",
        from: period.start,
        to: period.end,
      })
    ),
  ]);
  const comparisons = await Promise.all(
    [REPORTING_CURRENCY, ...others.map((a) => a.currency)].map(async (currency) => ({
      currency,
      rows: await budgetVsActual(userId, period.label, period.start, period.end, currency),
      uncategorised: uncategorised.find((t) => t.currency === currency)?.out ?? 0,
    }))
  );
  return comparisons.filter(
    (c) => c.currency === REPORTING_CURRENCY || c.rows.length > 0 || c.uncategorised > 0
  );
}

export default async function BudgetPage(props: { searchParams: Promise<{ month?: string }> }) {
  const userId = await requireUserId();
  const period = await budgetPeriod(userId, (await props.searchParams).month);

  const [comparisons, lineRows, changes, income, categories, accounts] = await Promise.all([
    compare(userId, period),
    prisma.budgetLine.findMany({
      where: { userId },
      include: BUDGET_LINE_INCLUDE,
      orderBy: [{ active: "desc" }, { name: "asc" }],
    }),
    prisma.budgetLineRevision.findMany({
      where: { userId, scheduled: true },
      orderBy: { effectivePeriod: "asc" },
    }),
    listIncomePlan(userId),
    loadCategories(userId, [{ name: "asc" }, { kind: "asc" }]),
    loadAccounts(userId, {}),
  ]);
  const lines = lineRows.map(toBudgetLineDTO);
  const range = (label: string) => parseBudgetPeriodLabel(label, period.startDay)!;
  const coming = Array.from({ length: MAX_PERIODS_AHEAD }, (_, i) => {
    const label = shiftBudgetPeriod(period.current, i + 1);
    return [label, formatBudgetPeriod(range(label))] as const;
  });

  // Cash/credit split, grouped by funding-account currency (§5.4).
  const planned = new Map<string, { cash: number; credit: number }>();
  for (const line of lines) {
    if (!line.active) continue;
    const split = planned.get(line.fundingAccountCurrency) ?? { cash: 0, credit: 0 };
    split[line.paymentMethod] += line.normalizedMonthly;
    planned.set(line.fundingAccountCurrency, split);
  }
  const plannedIncome = income.reduce((sum, i) => sum + i.monthlyAmount, 0);
  const reporting = planned.get(REPORTING_CURRENCY) ?? { cash: 0, credit: 0 };
  const surplus = plannedIncome - reporting.cash - reporting.credit;

  return (
    <Page title="Budget" className="space-y-8">
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <Stat
          label="Planned income / mo"
          value={formatMoney(plannedIncome, REPORTING_CURRENCY)}
          className="text-xl font-bold amount amount-positive"
        />
        {[...planned].map(([currency, { cash, credit }]) => (
          <Stat
            key={currency}
            label={`Planned expenses / mo (${currency})`}
            value={formatMoney(cash + credit, currency)}
            className="text-xl font-bold amount amount-negative"
          >
            <div className="mt-2 flex justify-between text-xs text-muted">
              <span>
                Cash <span className="amount">{formatMoney(cash, currency)}</span>
              </span>
              <span>
                Credit <span className="amount">{formatMoney(credit, currency)}</span>
              </span>
            </div>
          </Stat>
        ))}
        <Stat
          label={`${surplus >= 0 ? "Surplus" : "Deficit"} / mo (${REPORTING_CURRENCY})`}
          value={formatMoney(surplus, REPORTING_CURRENCY, { sign: true })}
          className={`text-xl font-bold ${amountClass(surplus)}`}
        >
          <div className="mt-2 text-xs text-muted">income − planned expenses</div>
        </Stat>
      </section>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <h2 className="section-title">Budget vs actual</h2>
            {period.isPast && (
              <span className="inline-flex items-center gap-1 rounded-full border border-border-strong px-2 py-0.5 text-[11px] font-medium text-muted">
                <Lock size={11} aria-hidden /> Saved budget
              </span>
            )}
          </div>
          <PeriodNav period={period} href={(label) => `/budget?month=${label}`} />
        </div>
        {period.isPast && (
          <p className="text-xs text-muted mb-3">
            Past period — changes to budget lines below apply from {period.current} onward. Click
            the pencil to adjust a category for {period.label}.
          </p>
        )}
        {period.label > period.current && (
          <p className="text-xs text-muted mb-3">
            Coming period:{" "}
            {formatMoney(comparisons[0].rows.reduce((sum, r) => sum + r.budgeted, 0), REPORTING_CURRENCY)}{" "}
            planned. To change it, edit a budget line below and choose when it starts.
          </p>
        )}
        <div className="space-y-4">
          {comparisons.map(({ currency, rows, uncategorised }) => (
            <div key={currency}>
              {/* Saved budgets can be adjusted in the reporting currency only. */}
              <div className="card p-0! overflow-hidden">
                <BudgetActualTable
                  rows={rows}
                  currency={currency}
                  period={period.label}
                  isPast={period.isPast && currency === REPORTING_CURRENCY}
                />
              </div>
              {uncategorised > 0 && (
                <p className="mt-2 text-xs text-muted">
                  Not counted above:{" "}
                  <span className="amount">{formatMoney(uncategorised, currency)}</span> spent
                  without a category.{" "}
                  <Link
                    href={`/transactions?category=none&direction=out&${spendingQuery(period, currency)}`}
                    className="text-secondary underline"
                  >
                    Add categories
                  </Link>
                </p>
              )}
            </div>
          ))}
        </div>
      </section>

      <BudgetLines
        lines={lines}
        // An income category only where a line uses it, so that line's form shows its own.
        categories={categories.filter(
          (c) => c.kind !== "income" || lines.some((line) => line.categoryId === c.id)
        )}
        accounts={accounts}
        today={localDate()}
        coming={coming}
        scheduled={changes.map((change) => ({
          budgetLineId: change.budgetLineId,
          period: change.effectivePeriod,
          starts: localDate(range(change.effectivePeriod).start),
          normalizedMonthly: Number(change.normalizedMonthly),
          active: change.active,
        }))}
      />
      <IncomePlan items={income} currency={REPORTING_CURRENCY} />
    </Page>
  );
}
