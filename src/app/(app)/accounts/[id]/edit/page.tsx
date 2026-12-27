import { notFound } from "next/navigation";
import { requireUserId } from "@/lib/current-user";
import { loadAccounts } from "@/lib/page-data";
import { AccountForm } from "@/components/account-form";
import { Page } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit account" };

export default async function EditAccountPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const [account] = await loadAccounts(await requireUserId(), { id });
  if (!account) notFound();

  return (
    <Page title={`Edit ${account.name}`}>
      <AccountForm account={account} />
    </Page>
  );
}
