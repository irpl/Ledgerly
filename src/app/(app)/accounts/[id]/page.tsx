import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import {
  availableCredit,
  creditUsed,
  payoffProgress,
  nextLoanPayment,
  ACCOUNT_TYPE_LABELS,
  LIABILITY_TYPES,
} from "@/lib/account-shared";
import { formatMoney, amountClass } from "@/lib/money";
import { localDate } from "@/lib/dates";
import { runningBalance, monthlyIncomeExpense, categorySpend } from "@/lib/analytics";
import { resolvePeriod } from "@/lib/period";
import { requireUserId } from "@/lib/current-user";
import { loadAccounts, spendingQuery } from "@/lib/page-data";
import { toTransactionDTO, TRANSACTION_INCLUDE } from "@/lib/transactions";
import { editHref } from "@/lib/transaction-shared";
import { ArchiveButton } from "@/components/archive-button";
import { RunningBalanceChart } from "@/components/charts/running-balance-chart";
import { IncomeExpenseChart } from "@/components/charts/income-expense-chart";
import { CategoryDonut } from "@/components/charts/category-donut";
import { Section, Stat, Tag, TransactionLink, also } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Account" };

const FIGURE = "text-2xl font-bold tabular-nums";

export default async function AccountDetailPage(props: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId();
  const { id } = await props.params;
  const [account] = await loadAccounts(userId, { id });
  if (!account) notFound();

  const { currency, creditLimit, loanDetails } = account;
  const money = (minor: number) => formatMoney(minor, currency);
  const credit = availableCredit(account);
  const payoff = payoffProgress(account);

  const month = resolvePeriod(undefined);
  const [transactions, balancePoints, overTime, spendByCurrency] = await Promise.all([
    prisma.transaction.findMany({
      where: { accountId: id },
      orderBy: { occurredAt: "desc" },
      take: 20,
      include: TRANSACTION_INCLUDE,
    }),
    runningBalance(id, 90),
    monthlyIncomeExpense(userId, 6, id),
    categorySpend(userId, month.start, month.end, id),
  ]);
  const incomeExpense = overTime.get(currency);
  const spending = spendByCurrency.get(currency);

  return (
    <div className="space-y-8">
      <header className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold wrap-anywhere">
            {account.icon && <span className="mr-2">{account.icon}</span>}
            {account.name}
            {account.archived && <Tag className="align-middle">archived</Tag>}
          </h1>
          <p className="text-sm text-muted">
            {ACCOUNT_TYPE_LABELS[account.type]} · {currency}
          </p>
        </div>
        <div className="flex gap-2">
          {LIABILITY_TYPES.includes(account.type) && !account.archived && (
            <Link href={`/transfers/new?to=${id}`} className="btn-primary">
              Record payment
            </Link>
          )}
          <Link href={`/accounts/${id}/edit`} className="btn-ghost">
            Edit
          </Link>
          <ArchiveButton accountId={id} archived={account.archived} />
        </div>
      </header>

      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <Stat
          label="Current balance"
          value={money(account.currentBalance)}
          className={`${FIGURE} ${amountClass(account.currentBalance)}`}
        />
        {credit !== null && creditLimit !== null && (
          <>
            <Stat label="Available credit" value={money(credit)} className={FIGURE}>
              <div className="text-xs text-muted mt-1">of {money(creditLimit)} limit</div>
            </Stat>
            <Stat
              label="Utilization"
              value={`${Math.round(creditUsed(account))}%`}
              className={FIGURE}
            />
          </>
        )}
        {loanDetails && (
          <>
            <Stat
              label="Payoff progress"
              value={payoff !== null ? `${Math.round(payoff * 100)}%` : "—"}
              className={FIGURE}
            >
              <div className="text-xs text-muted mt-1">
                of {money(loanDetails.originalPrincipal)} principal
              </div>
            </Stat>
            <Stat label="Monthly payment" value={money(loanDetails.monthlyPayment)} className={FIGURE}>
              {loanDetails.nextPaymentDate && (
                <div className="text-xs text-muted mt-1">
                  next {nextLoanPayment(loanDetails.nextPaymentDate, localDate())}
                </div>
              )}
            </Stat>
          </>
        )}
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card">
          <div className="text-xs text-muted mb-2">Running balance · last 90 days</div>
          <RunningBalanceChart data={balancePoints} currency={currency} />
        </div>
        {incomeExpense && (
          <div className="card">
            <div className="text-xs text-muted mb-2">Income vs expenses · last 6 months</div>
            <IncomeExpenseChart data={incomeExpense} currency={currency} />
          </div>
        )}
      </section>

      {spending && (
        <Section title="Spending by category · this month">
          <div className="card max-w-xl">
            <CategoryDonut
              data={spending}
              currency={currency}
              linkQuery={`account=${id}&${spendingQuery(month, currency)}`}
            />
          </div>
        </Section>
      )}

      <Section
        title="Recent transactions"
        action={
          <Link href={`/transactions?account=${id}`} className="text-sm text-secondary underline">
            See all
          </Link>
        }
      >
        {transactions.length === 0 ? (
          <p className="text-muted text-sm">No transactions yet.</p>
        ) : (
          <ul className="list-card">
            {transactions.map(toTransactionDTO).map((t) => (
              <TransactionLink key={t.id} t={t} href={editHref(t.id, `/transactions?account=${id}`)}>
                {localDate(t.occurredAt)}
                {also(t.categoryName)}
                {t.status === "pending_review" && (
                  <span className="text-warning"> · pending review</span>
                )}
              </TransactionLink>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
