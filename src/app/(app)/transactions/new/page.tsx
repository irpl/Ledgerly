import { requireUserId } from "@/lib/current-user";
import { loadAccounts, loadCategories, loadVendors } from "@/lib/page-data";
import { TransactionForm } from "@/components/transaction-form";
import { Page } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function NewTransactionPage() {
  const userId = await requireUserId();
  const [accounts, categories, vendors] = await Promise.all([
    loadAccounts(userId),
    loadCategories(userId),
    loadVendors(userId),
  ]);

  return (
    <Page title="Add transaction">
      {accounts.length === 0 ? (
        <p className="text-muted">Create an account first.</p>
      ) : (
        <TransactionForm accounts={accounts} categories={categories} vendors={vendors} />
      )}
    </Page>
  );
}
