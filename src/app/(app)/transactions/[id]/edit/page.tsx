import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/current-user";
import { toTransactionDTO, transferDescription, TRANSACTION_INCLUDE } from "@/lib/transactions";
import { editHref, returnPage } from "@/lib/transaction-shared";
import { formatMoney, amountClass } from "@/lib/money";
import { localDate } from "@/lib/dates";
import { loadAccounts, loadCategories, loadVendors } from "@/lib/page-data";
import { TransactionForm } from "@/components/transaction-form";
import { TransferForm } from "@/components/transfer-form";
import { DeleteTransactionButton } from "@/components/delete-transaction-button";
import { Page, also } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit transaction" };

const find = (id: string, userId: string) =>
  prisma.transaction.findFirst({ where: { id, account: { userId } }, include: TRANSACTION_INCLUDE });

type Found = NonNullable<Awaited<ReturnType<typeof find>>>;

/** A payment or interest charge a loan-linked budget line made, which follows its source transaction. */
async function LoanPayment({
  payment,
  userId,
  returnTo,
}: {
  payment: Found;
  userId: string;
  returnTo: string;
}) {
  const { account, occurredAt, description } = payment;
  const amount = Number(payment.amount);
  const source = await find(payment.loanSourceId!, userId);
  return (
    <Page title={amount < 0 ? "Loan interest" : "Loan payment"}>
      <div className="card max-w-lg space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium">{account.name}</div>
            <div className="text-xs text-muted">
              {localDate(occurredAt)}
              {also(description)}
            </div>
          </div>
          <div className={`text-sm font-semibold ${amountClass(amount)}`}>
            {formatMoney(amount, account.currency, { sign: true })}
          </div>
        </div>
        <p className="text-xs text-muted">
          This was added because a budget line pays down a loan. It follows the transaction it
          came from: edit or delete that one to change it.
        </p>
        {source && (
          <Link href={editHref(source.id, returnTo)} className="btn-ghost w-fit">
            Open {source.account.name}
            {also(source.category?.name)} transaction
          </Link>
        )}
      </div>
    </Page>
  );
}

export default async function EditTransactionPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ back?: string | string[] }>;
}) {
  const userId = await requireUserId();
  const { id } = await props.params;
  const returnTo = returnPage((await props.searchParams).back);
  const transaction = await find(id, userId);
  if (!transaction) notFound();
  if (transaction.loanSourceId) {
    return <LoanPayment payment={transaction} userId={userId} returnTo={returnTo} />;
  }

  const { transferGroupId } = transaction;
  const legs = transferGroupId
    ? await prisma.transaction.findMany({
        where: { transferGroupId },
        include: { account: true },
        orderBy: { amount: "asc" },
      })
    : [];
  // An archived account still has to show up on its own transactions.
  const used = [transaction.accountId, ...legs.map((leg) => leg.accountId)];
  const accounts = await loadAccounts(userId, { OR: [{ archived: false }, { id: { in: used } }] });

  if (!transferGroupId) {
    return (
      <Page
        title="Edit transaction"
        actions={<DeleteTransactionButton transactionId={id} returnTo={returnTo} />}
      >
        <TransactionForm
          accounts={accounts}
          categories={await loadCategories(userId)}
          vendors={await loadVendors(userId)}
          transaction={toTransactionDTO(transaction)}
          returnTo={returnTo}
        />
      </Page>
    );
  }

  const [out, into] = legs;
  return (
    <Page
      title="Edit transfer"
      actions={<DeleteTransactionButton transactionId={id} isTransfer returnTo={returnTo} />}
    >
      {legs.length === 2 ? (
        <TransferForm
          accounts={accounts}
          returnTo={returnTo}
          transfer={{
            groupId: transferGroupId,
            fromAccountId: out.accountId,
            toAccountId: into.accountId,
            amount: -Number(out.amount),
            toAmount: Number(into.amount),
            occurredAt: out.occurredAt.toISOString(),
            // Left blank when it is the automatic one, so it follows a changed account.
            description:
              out.description === transferDescription(out.account.name, into.account.name)
                ? null
                : out.description,
            notes: out.notes,
          }}
        />
      ) : (
        <p className="text-muted">
          The other side of this transfer is missing, so it can only be deleted.
        </p>
      )}
    </Page>
  );
}
