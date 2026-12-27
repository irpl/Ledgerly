import { requireUserId } from "@/lib/current-user";
import { loadAccounts } from "@/lib/page-data";
import { TransferForm } from "@/components/transfer-form";
import { Page } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "New transfer" };

export default async function NewTransferPage(props: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const accounts = await loadAccounts(await requireUserId());
  const { from, to } = await props.searchParams;

  return (
    <Page title="New transfer">
      {accounts.length < 2 ? (
        <p className="text-muted">You need at least two accounts to make a transfer.</p>
      ) : (
        <TransferForm accounts={accounts} initialFromId={from} initialToId={to} />
      )}
    </Page>
  );
}
