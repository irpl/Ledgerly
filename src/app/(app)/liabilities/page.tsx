import Link from "next/link";
import { getLiabilityRows } from "@/lib/liabilities";
import { requireUserId } from "@/lib/current-user";
import {
  availableCredit,
  nextLoanPayment,
  payoffProgress,
  type AccountDTO,
} from "@/lib/account-shared";
import { localDate } from "@/lib/dates";
import { formatMoney, amountClass } from "@/lib/money";
import { Page, Table } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Loans & credit" };

const FIGURES = ["Limit", "Balance", "Available", "Budget", "Spent", "Remaining"];

/** A loan's progress, or what kind of account it is. */
function summary(account: AccountDTO): string {
  if (account.type !== "loan") return `Credit card · ${account.currency}`;
  const { loanDetails: loan } = account;
  const payoff = payoffProgress(account);
  const parts = [
    payoff !== null && `${Math.round(payoff * 100)}% paid off`,
    loan && `${loan.interestRate}%`,
    loan?.nextPaymentDate && `next ${nextLoanPayment(loan.nextPaymentDate, localDate())}`,
  ];
  return parts.filter(Boolean).join(" · ");
}

export default async function LiabilitiesPage() {
  const rows = await getLiabilityRows(await requireUserId());

  return (
    <Page
      title="Loans & credit"
      actions={
        <Link href="/transfers/new" className="btn-primary">
          Record payment
        </Link>
      }
    >
      {rows.length === 0 ? (
        <p className="text-muted">
          No loans or credit cards yet.{" "}
          <Link href="/accounts/new" className="text-secondary underline">
            Add one as an account
          </Link>
          .
        </p>
      ) : (
        <Table columns={[["Name"], ...FIGURES.map((f) => [f, "text-right"] as const), [""]]}>
          {rows.map(({ account, budget, spent, remaining }) => {
            const money = (minor: number | null) =>
              minor === null ? "—" : formatMoney(minor, account.currency);
            return (
              <tr key={account.id} className="hover:bg-surface-raised transition-colors duration-150">
                <td className="p-3">
                  <Link
                    href={`/accounts/${account.id}`}
                    className="font-medium hover:underline cursor-pointer"
                  >
                    {account.name}
                  </Link>
                  <div className="text-xs text-muted">{summary(account)}</div>
                </td>
                <td className="num-cell">{money(account.creditLimit)}</td>
                <td className={`num-cell ${amountClass(account.currentBalance)}`}>
                  {money(account.currentBalance)}
                </td>
                <td className="num-cell">{money(availableCredit(account))}</td>
                <td className="num-cell">{money(budget)}</td>
                <td className="num-cell">{money(spent)}</td>
                <td className={`num-cell ${remaining === null ? "" : amountClass(remaining)}`}>
                  {money(remaining)}
                </td>
                <td className="p-3 text-right">
                  <Link href={`/transfers/new?to=${account.id}`} className="btn-ghost btn-sm">
                    Pay
                  </Link>
                </td>
              </tr>
            );
          })}
        </Table>
      )}

      <p className="text-xs text-muted max-w-2xl">
        Spent counts this calendar month: purchases less refunds for cards, payments
        received for loans. Remaining = budget − spent. Loan payments are recorded as
        transfers and reduce the remaining principal in full, unless the budget line
        splits them and charges interest.
      </p>
    </Page>
  );
}
