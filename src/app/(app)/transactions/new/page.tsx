import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/current-user";
import { loadAccounts, loadCategories, loadVendors } from "@/lib/page-data";
import { TransactionForm } from "@/components/transaction-form";
import { Page } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Add transaction" };

/** What a bank alert waiting in Review says about its transaction. */
async function readAlert(userId: string, id: string, accounts: { id: string; name: string }[]) {
  const email = await prisma.rawEmail.findFirst({ where: { id, userId, transaction: null } });
  if (!email) return undefined;
  const text = `${email.subject} ${email.body}`.toLowerCase();
  // The longest account name it mentions wins; the form lets the user change it.
  const [account] = accounts
    .filter((a) => text.includes(a.name.toLowerCase()))
    .sort((a, b) => b.name.length - a.name.length);
  return {
    id,
    occurredAt: email.receivedAt.toISOString(),
    // As long as a description may be.
    description: email.subject.slice(0, 500),
    notes: null,
    accountId: account?.id,
    direction: /deposit|credited|received/.test(text) ? ("in" as const) : ("out" as const),
  };
}

export default async function NewTransactionPage(props: {
  searchParams: Promise<{ email?: string | string[] }>;
}) {
  const userId = await requireUserId();
  const { email } = await props.searchParams;
  const [accounts, categories, vendors] = await Promise.all([
    loadAccounts(userId),
    loadCategories(userId),
    loadVendors(userId),
  ]);
  const alert = typeof email === "string" ? await readAlert(userId, email, accounts) : undefined;

  return (
    <Page title="Add transaction">
      {accounts.length === 0 ? (
        <p className="text-muted">Create an account first.</p>
      ) : (
        <TransactionForm
          accounts={accounts}
          categories={categories}
          vendors={vendors}
          alert={alert}
          returnTo={alert && "/review"}
        />
      )}
    </Page>
  );
}
