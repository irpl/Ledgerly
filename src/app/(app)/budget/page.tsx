import Link from "next/link";
import { Lock } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { BUDGET_LINE_INCLUDE, toBudgetLineDTO } from "@/lib/budget";
import { toAccountDTO } from "@/lib/accounts";
import type { CategoryDTO, CategoryKindValue } from "@/lib/category-shared";
import type { IncomePlanDTO, ScheduledChangeDTO } from "@/lib/budget-shared";
import { MAX_PERIODS_AHEAD } from "@/lib/budget-history";
import { formatMoney, amountClass } from "@/lib/money";
import { BudgetManager } from "@/components/budget-manager";
import { BudgetActualTable } from "@/components/budget-actual-table";
import { budgetVsActual } from "@/lib/analytics";
import {
  formatBudgetPeriod,
  parseBudgetPeriodLabel,
  resolveBudgetPeriod,
  shiftBudgetPeriod,
} from "@/lib/period";
import { requireUserId } from "@/lib/current-user";
import { localDate } from "@/lib/dates";

export const dynamic = "force-dynamic";

const REPORTING_CURRENCY = process.env.REPORTING_CURRENCY ?? "JMD";

export default async function BudgetPage(props: {
  searchParams: Promise<{ month?: string }>;
}) {
  const userId = await requireUserId();
  const searchParams = await props.searchParams;

  // The period anchor is per-user (Settings → Budget period); 1 = calendar months.
  const { budgetStartDay } = (await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { budgetStartDay: true },
  }));
  const currentPeriod = resolveBudgetPeriod(budgetStartDay);
  const period =
    (searchParams.month && parseBudgetPeriodLabel(searchParams.month, budgetStartDay)) ||
    currentPeriod;
  const selectedMonth = period.label;
  const currentLabel = currentPeriod.label;

  const lastLabel = shiftBudgetPeriod(currentLabel, MAX_PERIODS_AHEAD);

  const [lines, incomeRows, categories, accounts, scheduledRows] = await Promise.all([
    prisma.budgetLine.findMany({
      where: { userId },
      include: BUDGET_LINE_INCLUDE,
      orderBy: [{ active: "desc" }, { name: "asc" }],
    }),
    prisma.incomePlan.findMany({ where: { userId }, orderBy: { label: "asc" } }),
    prisma.category.findMany({
      where: { userId, kind: { in: ["expense", "both"] } },
      orderBy: { name: "asc" },
    }),
    prisma.account.findMany({
      where: { userId, archived: false },
      include: { loanDetails: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.budgetLineRevision.findMany({
      where: { userId, effectivePeriod: { gt: currentLabel } },
      orderBy: { effectivePeriod: "asc" },
    }),
  ]);
  const scheduled: ScheduledChangeDTO[] = scheduledRows.map((r) => ({
    budgetLineId: r.budgetLineId,
    period: r.effectivePeriod,
    starts: localDate(parseBudgetPeriodLabel(r.effectivePeriod, budgetStartDay)!.start),
    normalizedMonthly: Number(r.normalizedMonthly),
    active: r.active,
  }));
  const comingPeriods = Array.from({ length: MAX_PERIODS_AHEAD }, (_, i) => {
    const value = shiftBudgetPeriod(currentLabel, i + 1);
    return { value, label: formatBudgetPeriod(parseBudgetPeriodLabel(value, budgetStartDay)!) };
  });

  const budgetLines = lines.map(toBudgetLineDTO);
  const incomePlan: IncomePlanDTO[] = incomeRows.map((i) => ({
    id: i.id,
    label: i.label,
    monthlyAmount: Number(i.monthlyAmount),
  }));
  const categoryDTOs: CategoryDTO[] = categories.map((c) => ({
    id: c.id,
    name: c.name,
    kind: c.kind as CategoryKindValue,
    parentId: c.parentId,
    color: c.color,
    icon: c.icon,
    isDefault: c.isDefault,
  }));

  // Cash/credit split and totals, grouped by funding-account currency (§5.4).
  const byCurrency = new Map<string, { total: number; cash: number; credit: number }>();
  for (const line of budgetLines) {
    if (!line.active) continue;
    const entry =
      byCurrency.get(line.fundingAccountCurrency) ?? { total: 0, cash: 0, credit: 0 };
    entry.total += line.normalizedMonthly;
    if (line.paymentMethod === "cash") entry.cash += line.normalizedMonthly;
    else entry.credit += line.normalizedMonthly;
    byCurrency.set(line.fundingAccountCurrency, entry);
  }

  const plannedIncome = incomePlan.reduce((sum, i) => sum + i.monthlyAmount, 0);
  const reportingExpenses = byCurrency.get(REPORTING_CURRENCY)?.total ?? 0;
  const surplus = plannedIncome - reportingExpenses;

  const actualRows = await budgetVsActual(userId, selectedMonth, period.start, period.end);
  const isPast = selectedMonth < currentLabel;
  const isFuture = selectedMonth > currentLabel;

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold">Budget</h1>

      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <div className="card">
          <div className="text-xs text-muted mb-1">Planned income / mo</div>
          <div className="text-xl font-bold amount amount-positive">
            {formatMoney(plannedIncome, REPORTING_CURRENCY)}
          </div>
        </div>
        {[...byCurrency.entries()].map(([currency, s]) => (
          <div key={currency} className="card">
            <div className="text-xs text-muted mb-1">Planned expenses / mo ({currency})</div>
            <div className="text-xl font-bold amount amount-negative">
              {formatMoney(s.total, currency)}
            </div>
            <div className="mt-2 flex justify-between text-xs text-muted">
              <span>
                Cash <span className="amount">{formatMoney(s.cash, currency)}</span>
              </span>
              <span>
                Credit <span className="amount">{formatMoney(s.credit, currency)}</span>
              </span>
            </div>
          </div>
        ))}
        <div className="card">
          <div className="text-xs text-muted mb-1">
            {surplus >= 0 ? "Surplus" : "Deficit"} / mo ({REPORTING_CURRENCY})
          </div>
          <div className={`text-xl font-bold ${amountClass(surplus)}`}>
            {formatMoney(surplus, REPORTING_CURRENCY, { sign: true })}
          </div>
          <div className="mt-2 text-xs text-muted">income − planned expenses</div>
        </div>
      </section>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-muted uppercase tracking-wide">
              Budget vs actual
            </h2>
            {isPast && (
              <span className="inline-flex items-center gap-1 rounded-full border border-border-strong px-2 py-0.5 text-[11px] font-medium text-muted">
                <Lock size={11} aria-hidden /> Saved budget
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-sm">
            <Link
              href={`/budget?month=${shiftBudgetPeriod(selectedMonth, -1)}`}
              className="btn-ghost px-2.5! py-1!"
              aria-label="Previous period"
            >
              ‹
            </Link>
            <span className="text-center">
              <span className="font-medium amount block">{selectedMonth}</span>
              {budgetStartDay !== 1 && (
                <span className="text-xs text-muted block">
                  {formatBudgetPeriod(period)}
                </span>
              )}
            </span>
            <Link
              href={`/budget?month=${shiftBudgetPeriod(selectedMonth, 1)}`}
              className={`btn-ghost px-2.5! py-1! ${
                selectedMonth >= lastLabel ? "pointer-events-none opacity-40" : ""
              }`}
              aria-label="Next period"
              aria-disabled={selectedMonth >= lastLabel}
            >
              ›
            </Link>
          </div>
        </div>
        {isFuture && (
          <p className="text-xs text-muted mb-3">
            Coming period: {formatMoney(actualRows.reduce((sum, r) => sum + r.budgeted, 0), REPORTING_CURRENCY)}{" "}
            planned. To change it, edit a budget line below and choose when it starts.
          </p>
        )}
        {isPast && (
          <p className="text-xs text-muted mb-3">
            Past period — changes to budget lines below apply from {currentLabel} onward. Click the pencil to adjust a category for {selectedMonth}.
          </p>
        )}
        <div className="card p-0! overflow-hidden">
          <BudgetActualTable
            rows={actualRows}
            currency={REPORTING_CURRENCY}
            period={selectedMonth}
            isPast={isPast}
          />
        </div>
      </section>

      <BudgetManager
        budgetLines={budgetLines}
        incomePlan={incomePlan}
        categories={categoryDTOs}
        accounts={accounts.map(toAccountDTO)}
        today={localDate()}
        scheduled={scheduled}
        comingPeriods={comingPeriods}
      />
    </div>
  );
}
