import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, Lock } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { REPORTING_CURRENCY } from "@/lib/reporting-currency";
import { requireUserId } from "@/lib/current-user";
import { toTransactionDTO, TRANSACTION_INCLUDE } from "@/lib/transactions";
import { editHref } from "@/lib/transaction-shared";
import { getCategoryBudgetForPeriod } from "@/lib/budget-history";
import { formatMoney } from "@/lib/money";
import { localDate } from "@/lib/dates";
import { budgetPeriod } from "@/lib/page-data";
import { transactionWhere } from "@/lib/transaction-search";
import { PeriodNav } from "@/components/period-nav";
import { BudgetLeft, TransactionLink, also } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Budget category" };

/**
 * The transactions behind one row of Budget vs actual. The filter mirrors
 * budgetVsActual (confirmed, not a transfer, spending or money back, inside the period) so
 * the list adds up to the "spent" figure on /budget.
 */
export default async function BudgetCategoryPage(props: {
  params: Promise<{ categoryId: string }>;
  searchParams: Promise<{ month?: string; currency?: string }>;
}) {
  const userId = await requireUserId();
  const { categoryId } = await props.params;
  const { month, currency: wanted = "" } = await props.searchParams;
  const currency = /^[A-Z]{3}$/.test(wanted) ? wanted : REPORTING_CURRENCY;

  const [period, category] = await Promise.all([
    budgetPeriod(userId, month),
    prisma.category.findFirst({ where: { id: categoryId, userId }, select: { name: true } }),
  ]);
  if (!category) notFound();

  const [rows, { budgeted, overridden, lines }] = await Promise.all([
    prisma.transaction.findMany({
      where: transactionWhere(userId, {
        currency,
        categoryId,
        status: "confirmed",
        spending: true,
        excludeTransfers: true,
        from: period.start,
        to: period.end,
      }),
      include: TRANSACTION_INCLUDE,
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    }),
    getCategoryBudgetForPeriod(userId, period.label, categoryId, currency),
  ]);
  const transactions = rows.map(toTransactionDTO);
  const spent = Math.max(0, transactions.reduce((sum, t) => sum - t.amount, 0));
  // Set to 0 by hand is a budget of 0, not a missing one.
  const hasBudget = budgeted > 0 || overridden;
  const money = (minor: number) =>
    formatMoney(minor, currency, { code: currency !== REPORTING_CURRENCY });
  const periodHref = (label: string) => `/budget/${categoryId}?month=${label}&currency=${currency}`;

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <Link
          href={`/budget?month=${period.label}`}
          className="inline-flex items-center gap-1 text-sm text-muted hover:text-foreground transition-colors duration-200"
        >
          <ChevronLeft size={16} aria-hidden /> Budget
        </Link>
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <h1 className="text-2xl font-bold wrap-anywhere">{category.name}</h1>
          <PeriodNav period={period} href={periodHref} />
        </div>
        <div className="card space-y-2 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="text-muted">
              <span className="amount text-foreground font-semibold">{money(spent)}</span>
              {hasBudget ? (
                <> of <span className="amount">{money(budgeted)}</span></>
              ) : (
                " spent · no budget"
              )}
            </span>
            {hasBudget && (
              <span className="amount shrink-0">
                <BudgetLeft left={budgeted - spent} money={money} label="left" />
              </span>
            )}
          </div>
          {period.isPast && (overridden || lines.length > 0) && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted border-t border-border-subtle pt-2">
              <span className="inline-flex items-center gap-1 shrink-0">
                <Lock size={11} aria-hidden />
                {overridden ? "Adjusted manually" : "Saved budget"}:
              </span>
              <span>
                {overridden
                  ? `${money(budgeted)} for ${period.label}`
                  : lines.map((l) => `${l.name} (${money(l.normalizedMonthly)})`).join(" · ")}
              </span>
            </div>
          )}
        </div>
      </header>

      {transactions.length === 0 ? (
        <p className="text-muted">No spending in this category for this period.</p>
      ) : (
        <ul className="list-card">
          {transactions.map((t) => (
            <TransactionLink key={t.id} t={t} href={editHref(t.id, periodHref(period.label))}>
              {localDate(t.occurredAt)} · {t.accountName}
              {also(t.vendorName && t.description)}
            </TransactionLink>
          ))}
        </ul>
      )}
    </div>
  );
}
