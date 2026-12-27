import Link from "next/link";
import { requireUserId } from "@/lib/current-user";
import { totalsByCurrency } from "@/lib/account-shared";
import { formatMoney, amountClass } from "@/lib/money";
import { loadAccounts } from "@/lib/page-data";
import { AccountGrid } from "@/components/account-card";
import { NoAccounts, Page, Section } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Accounts" };

export default async function AccountsPage(props: {
  searchParams: Promise<{ archived?: string }>;
}) {
  const userId = await requireUserId();
  const showArchived = (await props.searchParams).archived === "1";
  const accounts = await loadAccounts(userId, showArchived ? {} : undefined);
  const totals = totalsByCurrency(accounts);

  return (
    <Page
      title="Accounts"
      className="space-y-8"
      actions={
        <div className="flex items-center gap-3">
          <Link
            href={showArchived ? "/accounts" : "/accounts?archived=1"}
            className="text-sm text-muted hover:underline cursor-pointer"
          >
            {showArchived ? "Hide archived" : "Show archived"}
          </Link>
          <Link href="/accounts/new" className="btn-primary">
            + Account
          </Link>
        </div>
      }
    >
      {accounts.length === 0 && <NoAccounts />}
      {[...Map.groupBy(accounts, (a) => a.currency)].map(([currency, list]) => {
        const total = totals.get(currency) ?? 0;
        return (
          <Section
            key={currency}
            title={currency}
            action={
              <span className={`text-sm font-semibold tabular-nums ${amountClass(total)}`}>
                {formatMoney(total, currency)}
              </span>
            }
          >
            <AccountGrid accounts={list} />
          </Section>
        );
      })}
    </Page>
  );
}
