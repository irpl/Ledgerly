import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, Lock } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { SPENDING_WHERE } from "@/lib/analytics";
import { requireUserId } from "@/lib/current-user";
import { toTransactionDTO } from "@/lib/transactions";
import { getCategoryBudgetForPeriod } from "@/lib/budget-history";
import { formatMoney, amountClass } from "@/lib/money";
import { localDate } from "@/lib/dates";
import { CRITICAL_COLOR } from "@/lib/chart-colors";
import {
  formatBudgetPeriod,
  parseBudgetPeriodLabel,
  resolveBudgetPeriod,
  shiftBudgetPeriod,
} from "@/lib/period";

export const dynamic = "force-dynamic";

const REPORTING_CURRENCY = process.env.REPORTING_CURRENCY ?? "JMD";

/**
 * The transactions behind one row of Budget vs actual. The filter mirrors
 * budgetVsActual (confirmed, not a transfer, spending or money back, inside the period) so
 * the list adds up to the "spent" figure on /budget.
 */
export default async function BudgetCategoryPage(props: {
  params: Promise<{ categoryId: string }>;
  searchParams: Promise<{ month?: string }>;
}) {
  const userId = await requireUserId();
  const { categoryId } = await props.params;
  const searchParams = await props.searchParams;

  const [user, category] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { budgetStartDay: true } }),
    prisma.category.findFirst({ where: { id: categoryId, userId }, select: { id: true, name: true } }),
  ]);
  if (!category) notFound();

  const currentPeriod = resolveBudgetPeriod(user.budgetStartDay);
  const period =
    (searchParams.month && parseBudgetPeriodLabel(searchParams.month, user.budgetStartDay)) ||
    currentPeriod;

  const [rows, categoryBudget] = await Promise.all([
    prisma.transaction.findMany({
      where: {
        account: { userId },
        categoryId,
        status: "confirmed",
        transferGroupId: null,
        ...SPENDING_WHERE,
        occurredAt: { gte: period.start, lt: period.end },
      },
      include: { account: true, category: true, vendor: true },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    }),
    getCategoryBudgetForPeriod(userId, period.label, categoryId),
  ]);
  const transactions = rows.map(toTransactionDTO);
  const budgeted = categoryBudget.budgeted;
  const isPast = period.label < currentPeriod.label;
  const spent = Math.max(0, transactions.reduce((sum, t) => sum - t.amount, 0));
  const remaining = budgeted - spent;
  const money = (minor: number) => formatMoney(minor, REPORTING_CURRENCY, { code: false });
  const here = `/budget/${category.id}`;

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
          <h1 className="text-2xl font-bold">{category.name}</h1>
          <div className="flex items-center gap-2 text-sm">
            <Link
              href={`${here}?month=${shiftBudgetPeriod(period.label, -1)}`}
              className="btn-ghost px-2.5! py-1!"
              aria-label="Previous period"
            >
              ‹
            </Link>
            <span className="text-center">
              <span className="font-medium amount block">{period.label}</span>
              {user.budgetStartDay !== 1 && (
                <span className="text-xs text-muted block">{formatBudgetPeriod(period)}</span>
              )}
            </span>
            <Link
              href={`${here}?month=${shiftBudgetPeriod(period.label, 1)}`}
              className={`btn-ghost px-2.5! py-1! ${
                period.label >= currentPeriod.label ? "pointer-events-none opacity-40" : ""
              }`}
              aria-label="Next period"
              aria-disabled={period.label >= currentPeriod.label}
            >
              ›
            </Link>
          </div>
        </div>
        <div className="card space-y-2 text-sm">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-muted">
              <span className="amount text-foreground font-semibold">{money(spent)}</span>
              {budgeted > 0 ? (
                <> of <span className="amount">{money(budgeted)}</span></>
              ) : (
                " spent · no budget"
              )}
            </span>
            {budgeted > 0 && (
              <span className="amount shrink-0">
                {remaining < 0 ? (
                  <span style={{ color: CRITICAL_COLOR }}>over by {money(-remaining)}</span>
                ) : (
                  <>
                    {money(remaining)} <span className="text-muted">left</span>
                  </>
                )}
              </span>
            )}
          </div>
          {isPast && (categoryBudget.overridden || categoryBudget.lines.length > 0) && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted border-t border-border-subtle pt-2">
              <span className="inline-flex items-center gap-1 shrink-0">
                <Lock size={11} aria-hidden />
                {categoryBudget.overridden ? "Adjusted manually" : "Saved budget"}:
              </span>
              {categoryBudget.overridden ? (
                <span>{money(budgeted)} for {period.label}</span>
              ) : (
                <span>
                  {categoryBudget.lines
                    .map((l) => `${l.name} (${money(l.normalizedMonthly)})`)
                    .join(" · ")}
                </span>
              )}
            </div>
          )}
        </div>
      </header>

      {transactions.length === 0 ? (
        <p className="text-muted">No spending in this category for this period.</p>
      ) : (
        <ul className="card p-0! divide-y divide-border-subtle">
          {transactions.map((t) => (
            <li key={t.id}>
              <Link
                href={`/transactions/${t.id}/edit`}
                className="flex items-center justify-between gap-3 p-3 cursor-pointer transition-colors duration-200 hover:bg-surface-raised"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">
                    {t.vendorName ?? t.description ?? "—"}
                  </div>
                  <div className="text-xs text-muted truncate">
                    {localDate(t.occurredAt)} · {t.accountName}
                    {t.vendorName && t.description ? ` · ${t.description}` : ""}
                  </div>
                </div>
                <div className={`text-sm font-semibold whitespace-nowrap shrink-0 ${amountClass(t.amount)}`}>
                  {formatMoney(t.amount, t.accountCurrency, { sign: true })}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
