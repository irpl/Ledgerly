import Link from "next/link";
import type { ReactNode } from "react";
import { prisma } from "@/lib/prisma";
import { totalsByCurrency, LIABILITY_TYPES } from "@/lib/account-shared";
import { formatMoney, amountClass } from "@/lib/money";
import {
  budgetPeriodsFor,
  formatBudgetPeriod,
  resolvePeriod,
  PERIOD_PRESETS,
  PERIOD_LABELS,
} from "@/lib/period";
import { CRITICAL_COLOR, LINE_COLOR } from "@/lib/chart-colors";
import { monthlyIncomeExpense, categorySpend } from "@/lib/analytics";
import { plannedExpensesForPeriods } from "@/lib/budget-history";
import { REPORTING_CURRENCY } from "@/lib/reporting-currency";
import { requireUserId } from "@/lib/current-user";
import { getBills } from "@/lib/bills";
import { localDate } from "@/lib/dates";
import { budgetStartDay, loadAccounts, spendingQuery } from "@/lib/page-data";
import { AccountGrid } from "@/components/account-card";
import { BillsCard } from "@/components/bills-card";
import { IncomeExpenseChart } from "@/components/charts/income-expense-chart";
import { CategoryDonut } from "@/components/charts/category-donut";
import { Meter, NoAccounts, Page, Section, Stat } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard" };

const money = (minor: number, opts?: { sign?: boolean; code?: boolean }) =>
  formatMoney(minor, REPORTING_CURRENCY, opts);

/** One card per currency, the reporting currency first. */
function ByCurrency<T>({
  title,
  data,
  note = "",
  chart,
}: {
  title: string;
  data: Map<string, T>;
  note?: string;
  chart: (data: T, currency: string) => ReactNode;
}) {
  if (data.size === 0) return null;
  const rank = (currency: string) => (currency === REPORTING_CURRENCY ? "" : currency);
  return (
    <Section title={title}>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[...data]
          .sort(([a], [b]) => rank(a).localeCompare(rank(b)))
          .map(([currency, values]) => (
            <div key={currency} className="card">
              <div className="text-xs text-muted mb-2">
                {currency}
                {note}
              </div>
              {chart(values, currency)}
            </div>
          ))}
      </div>
    </Section>
  );
}

export default async function DashboardPage(props: {
  searchParams: Promise<{ period?: string }>;
}) {
  const userId = await requireUserId();
  const period = resolvePeriod((await props.searchParams).period);
  const periodName = PERIOD_LABELS[period.preset].toLowerCase();

  const today = localDate();
  const [accounts, overTime, byCategory, budgetLines, incomeRows, bills, startDay] =
    await Promise.all([
      loadAccounts(userId),
      monthlyIncomeExpense(userId, period.chartMonths),
      categorySpend(userId, period.start, period.end),
      prisma.budgetLine.findMany({
        where: { userId, active: true, fundingAccount: { currency: REPORTING_CURRENCY } },
      }),
      prisma.incomePlan.findMany({ where: { userId } }),
      getBills(userId, today),
      budgetStartDay(userId),
    ]);
  const billsDue = bills.filter((b) => b.dueCount > 0).length;
  const netWorth = totalsByCurrency(accounts);
  const isLiability = (a: (typeof accounts)[number]) => LIABILITY_TYPES.includes(a.type);
  const assets = accounts.filter((a) => !isLiability(a));
  const liabilities = accounts.filter(isLiability);

  // Planned figures (§5.6): income plan vs budget lines, cash/credit split.
  const planned = { cash: 0, credit: 0 };
  for (const line of budgetLines) planned[line.paymentMethod] += Number(line.normalizedMonthly);
  const plannedExpenses = planned.cash + planned.credit;
  const plannedIncome = incomeRows.reduce((sum, i) => sum + Number(i.monthlyAmount), 0);
  const surplus = plannedIncome - plannedExpenses;

  // Budget used runs over the user's own budget periods and leaves out spending
  // without a category, like /budget does.
  const budgetRange = budgetPeriodsFor(period.preset, startDay);
  const [budget, budgetSpend] = await Promise.all([
    plannedExpensesForPeriods(userId, budgetRange.labels, REPORTING_CURRENCY),
    categorySpend(userId, budgetRange.start, budgetRange.end),
  ]);
  const spent = (budgetSpend.get(REPORTING_CURRENCY) ?? [])
    .filter((c) => c.categoryId !== null)
    .reduce((sum, c) => sum + c.spent, 0);
  const budgetPct = (spent / budget) * 100;

  return (
    <Page
      title="Dashboard"
      className="space-y-8"
      actions={
        <div className="flex items-center gap-3 flex-wrap">
          {/* Period selector — one row, applies to charts and period totals. */}
          <nav className="flex gap-1.5" aria-label="Period">
            {PERIOD_PRESETS.map((p) => (
              <Link
                key={p}
                href={p === "this-month" ? "/" : `/?period=${p}`}
                aria-current={period.preset === p ? "true" : undefined}
                className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors duration-200 ${
                  period.preset === p
                    ? "border-secondary text-secondary bg-primary/20"
                    : "border-border-strong text-muted hover:bg-surface-raised"
                }`}
              >
                {PERIOD_LABELS[p]}
              </Link>
            ))}
          </nav>
          <Link href="/accounts/new" className="btn-primary">
            + Account
          </Link>
        </div>
      }
    >
      {bills.length > 0 && (
        <Section
          title={`Bills${billsDue > 0 ? ` · ${billsDue} need${billsDue === 1 ? "s" : ""} paying` : ""}`}
        >
          <BillsCard bills={bills} today={today} />
        </Section>
      )}

      <Section title="Net worth by currency">
        {netWorth.size === 0 ? (
          <NoAccounts />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[...netWorth].map(([currency, total]) => (
              <Stat
                key={currency}
                label={currency}
                value={formatMoney(total, currency)}
                className={`text-2xl font-bold ${amountClass(total)}`}
              />
            ))}
          </div>
        )}
      </Section>

      {(plannedIncome > 0 || plannedExpenses > 0) && (
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Stat
            label={`Planned ${surplus >= 0 ? "surplus" : "deficit"} / mo`}
            value={money(surplus, { sign: true })}
            className={`text-xl font-bold ${amountClass(surplus)}`}
          >
            <div className="mt-1 text-xs text-muted">
              {money(plannedIncome)} income − {money(plannedExpenses)} expenses
            </div>
          </Stat>
          <Stat
            label="Cash vs credit / mo"
            value={money(planned.cash)}
            className="text-xl font-bold amount"
          >
            <div className="mt-1 text-xs text-muted">
              cash · credit <span className="amount">{money(planned.credit)}</span>
            </div>
          </Stat>
          <Stat label={`Budget used (${periodName})`}>
            {budget <= 0 ? (
              <div className="text-sm text-muted mt-1">No budget set</div>
            ) : (
              <>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-xl font-bold amount">{Math.round(budgetPct)}%</span>
                  {spent > budget && (
                    <span className="text-xs text-negative">
                      over by <span className="amount">{money(spent - budget, { code: false })}</span>
                    </span>
                  )}
                </div>
                <Meter
                  percent={budgetPct}
                  className="mt-2 h-1.5"
                  fill="rounded-full"
                  style={{ backgroundColor: spent > budget ? CRITICAL_COLOR : LINE_COLOR }}
                />
                <div className="mt-1 text-xs text-muted amount">
                  {money(spent)} of {money(budget)}
                </div>
                {startDay !== 1 && (
                  <div className="mt-1 text-xs text-muted">{formatBudgetPeriod(budgetRange)}</div>
                )}
              </>
            )}
          </Stat>
        </section>
      )}

      <ByCurrency
        title="Income vs expenses"
        data={overTime}
        note={` · last ${period.chartMonths} months`}
        chart={(data, currency) => <IncomeExpenseChart data={data} currency={currency} />}
      />
      <ByCurrency
        title={`Spending by category · ${periodName}`}
        data={byCategory}
        chart={(data, currency) => (
          <CategoryDonut data={data} currency={currency} linkQuery={spendingQuery(period, currency)} />
        )}
      />

      {assets.length > 0 && (
        <Section title="Accounts">
          <AccountGrid accounts={assets} />
        </Section>
      )}
      {liabilities.length > 0 && (
        <Section title="Liabilities">
          <AccountGrid accounts={liabilities} />
        </Section>
      )}
    </Page>
  );
}
