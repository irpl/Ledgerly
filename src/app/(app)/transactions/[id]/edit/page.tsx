import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/current-user";
import { toAccountDTO } from "@/lib/accounts";
import { toTransactionDTO } from "@/lib/transactions";
import { formatMoney, amountClass, minorToMajor } from "@/lib/money";
import { localDate } from "@/lib/dates";
import type { CategoryDTO, CategoryKindValue } from "@/lib/category-shared";
import { TransferForm } from "@/components/transfer-form";
import { TransactionForm } from "@/components/transaction-form";
import { DeleteTransactionButton } from "@/components/delete-transaction-button";

export const dynamic = "force-dynamic";

export default async function EditTransactionPage(props: {
  params: Promise<{ id: string }>;
}) {
  const userId = await requireUserId();
  const { id } = await props.params;
  const [transaction, accounts, categories] = await Promise.all([
    prisma.transaction.findFirst({
      where: { id, account: { userId } },
      include: { account: true, category: true, vendor: true },
    }),
    prisma.account.findMany({
      where: { userId, archived: false },
      include: { loanDetails: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.category.findMany({
      where: { userId },
      orderBy: [{ kind: "asc" }, { name: "asc" }],
    }),
  ]);
  if (!transaction) notFound();

  const categoryDTOs: CategoryDTO[] = categories.map((c) => ({
    id: c.id,
    name: c.name,
    kind: c.kind as CategoryKindValue,
    parentId: c.parentId,
    color: c.color,
    icon: c.icon,
    isDefault: c.isDefault,
  }));

  if (transaction.loanSourceId) {
    const source = await prisma.transaction.findUnique({
      where: { id: transaction.loanSourceId },
      include: { account: true, category: true },
    });
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold">Loan payment</h1>
        <div className="card max-w-lg space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium">{transaction.account.name}</div>
              <div className="text-xs text-muted">
                {localDate(transaction.occurredAt)}
                {transaction.description ? ` · ${transaction.description}` : ""}
              </div>
            </div>
            <div className={`text-sm font-semibold ${amountClass(Number(transaction.amount))}`}>
              {formatMoney(Number(transaction.amount), transaction.account.currency, { sign: true })}
            </div>
          </div>
          <p className="text-xs text-muted">
            This payment was added because its budget line pays down this loan. It follows the
            transaction it came from: edit or delete that one to change it.
          </p>
          {source && (
            <Link
              href={`/transactions/${source.id}/edit`}
              className="btn-ghost w-fit"
            >
              Open {source.account.name}
              {source.category ? ` · ${source.category.name}` : ""} transaction
            </Link>
          )}
        </div>
      </div>
    );
  }

  if (transaction.transferGroupId) {
    const legs = await prisma.transaction.findMany({
      where: { transferGroupId: transaction.transferGroupId },
      include: { account: true },
      orderBy: { amount: "asc" },
    });
    const [outLeg, inLeg] = legs;
    // An archived account still has to be selectable, or saving would move the money.
    const transferAccounts = await prisma.account.findMany({
      where: { userId, OR: [{ archived: false }, { id: { in: legs.map((l) => l.accountId) } }] },
      include: { loanDetails: true },
      orderBy: { createdAt: "asc" },
    });
    return (
      <div className="space-y-6">
        <header className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">Edit transfer</h1>
          <DeleteTransactionButton transactionId={transaction.id} isTransfer />
        </header>
        {legs.length === 2 ? (
          <TransferForm
            accounts={transferAccounts.map(toAccountDTO)}
            initialFromId={outLeg.accountId}
            initialToId={inLeg.accountId}
            transfer={{
              groupId: transaction.transferGroupId,
              amount: Math.abs(minorToMajor(outLeg.amount)),
              toAmount: minorToMajor(inLeg.amount),
              occurredAt: outLeg.occurredAt.toISOString(),
              description: outLeg.description ?? "",
            }}
          />
        ) : (
          <p className="text-sm text-muted">
            One side of this transfer is missing. Delete it and record it again.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Edit transaction</h1>
        <DeleteTransactionButton transactionId={transaction.id} />
      </header>
      <TransactionForm
        accounts={accounts.map(toAccountDTO)}
        categories={categoryDTOs}
        transaction={toTransactionDTO(transaction)}
      />
    </div>
  );
}
