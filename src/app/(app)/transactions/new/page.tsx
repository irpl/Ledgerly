import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/current-user";
import { toAccountDTO } from "@/lib/accounts";
import type { CategoryDTO, CategoryKindValue } from "@/lib/category-shared";
import { TransactionForm } from "@/components/transaction-form";

export const dynamic = "force-dynamic";

export default async function NewTransactionPage(props: {
  searchParams: Promise<{ email?: string }>;
}) {
  const userId = await requireUserId();
  const { email: emailId } = await props.searchParams;
  const [accounts, categories, email] = await Promise.all([
    prisma.account.findMany({
      where: { userId, archived: false },
      include: { loanDetails: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.category.findMany({
      where: { userId },
      orderBy: [{ kind: "asc" }, { name: "asc" }],
    }),
    emailId
      ? prisma.rawEmail.findFirst({ where: { id: emailId, userId, transaction: null } })
      : null,
  ]);

  const categoryDTOs: CategoryDTO[] = categories.map((c) => ({
    id: c.id,
    name: c.name,
    kind: c.kind as CategoryKindValue,
    parentId: c.parentId,
    color: c.color,
    icon: c.icon,
    isDefault: c.isDefault,
  }));

  // Longest account name mentioned in the alert wins; the form lets the user change it.
  const text = email ? `${email.subject} ${email.body}`.toLowerCase() : "";
  const mentioned = accounts
    .filter((a) => text.includes(a.name.toLowerCase()))
    .sort((a, b) => b.name.length - a.name.length)[0];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Add transaction</h1>
      {accounts.length === 0 ? (
        <p className="text-muted">Create an account first.</p>
      ) : (
        <TransactionForm
          accounts={accounts.map(toAccountDTO)}
          categories={categoryDTOs}
          fromEmail={
            email
              ? {
                  id: email.id,
                  subject: email.subject,
                  receivedAt: email.receivedAt.toISOString(),
                  accountId: mentioned?.id,
                  direction: /deposit|credited|received/.test(text) ? "in" : "out",
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
