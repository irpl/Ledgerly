import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/current-user";
import { toTransactionDTO, TRANSACTION_INCLUDE } from "@/lib/transactions";
import {
  cleanSearchParams,
  filtersFromParams,
  transactionTotals,
  transactionWhere,
} from "@/lib/transaction-search";
import type { TransactionDTO } from "@/lib/transaction-shared";
import { formatMoney } from "@/lib/money";
import { TransactionSearch } from "@/components/transaction-search";
import { Page, TransactionLink, also } from "@/components/ui";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

const dateLabel = (t: TransactionDTO) =>
  new Date(t.occurredAt).toLocaleDateString("en-JM", {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
  });

function Badge({ className, children }: { className: string; children: string }) {
  return (
    <span
      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${className}`}
    >
      {children}
    </span>
  );
}

function Total({ label, amount, currency }: { label: string; amount: number; currency: string }) {
  if (amount <= 0) return null;
  return (
    <span className="whitespace-nowrap">
      {label} <span className="amount text-foreground">{formatMoney(amount, currency)}</span>
    </span>
  );
}

export default async function TransactionsPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const userId = await requireUserId();
  const raw = await props.searchParams;
  const params = cleanSearchParams(raw);
  const filters = filtersFromParams(params);
  const where = transactionWhere(userId, filters);
  const filtered = Object.keys(params).length > 0;

  const [count, totals, accounts, categories] = await Promise.all([
    prisma.transaction.count({ where }),
    // Transfers move money between the user's own accounts, and pending rows
    // aren't in any balance yet, so neither belongs in "out" and "in".
    transactionTotals(
      transactionWhere(userId, {
        ...filters,
        status: filters.status ?? "confirmed",
        excludeTransfers: true,
      })
    ),
    prisma.account.findMany({
      where: { userId },
      orderBy: [{ archived: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true, archived: true, currency: true },
    }),
    prisma.category.findMany({
      where: { userId },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(raw.page)) || 1));
  const rows = await prisma.transaction.findMany({
    where,
    include: TRANSACTION_INCLUDE,
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });
  const days = Map.groupBy(rows.map(toTransactionDTO), dateLabel);

  const query = (toPage: number) => {
    const q = new URLSearchParams(params);
    if (toPage > 1) q.set("page", String(toPage));
    return q.toString();
  };
  // The edit page returns here with the same filters and page.
  const back = query(page) && `?back=${encodeURIComponent(query(page))}`;

  const pageLink = (toPage: number, label: string) =>
    toPage >= 1 && toPage <= pages ? (
      <Link href={`/transactions?${query(toPage)}`} className="btn-ghost">
        {label}
      </Link>
    ) : (
      <span />
    );

  return (
    <Page
      title="Transactions"
      actions={
        <div className="flex items-center gap-3">
          <Link href="/transfers/new" className="btn-ghost">
            Transfer
          </Link>
          <Link href="/transactions/new" className="btn-primary">
            + Transaction
          </Link>
        </div>
      }
    >
      <TransactionSearch
        params={params}
        accounts={accounts.map(({ id, name, archived }) => ({
          id,
          name: name + (archived ? " (archived)" : ""),
        }))}
        categories={categories}
        currencies={[...new Set(accounts.map((a) => a.currency))].sort()}
      />

      {count > 0 && (
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm text-muted">
          <span>
            {count.toLocaleString("en-JM")} transaction{count === 1 ? "" : "s"}
          </span>
          {filtered && (
            <>
              {totals.map((t) => (
                <span key={t.currency} className="flex flex-wrap gap-x-4">
                  <Total label="Out" amount={t.out} currency={t.currency} />
                  <Total label="In" amount={t.in} currency={t.currency} />
                </span>
              ))}
              <Link href="/transactions" className="text-secondary underline">
                Clear filters
              </Link>
              {totals.length > 0 && (
                <span className="w-full text-xs">
                  Totals leave out transfers
                  {filters.status === "pending_review" ? "." : " and pending items."}
                </span>
              )}
            </>
          )}
        </div>
      )}

      {rows.length === 0 && (
        <p className="text-muted">
          {filtered ? "No transactions match. " : "No transactions yet. "}
          <Link
            href={filtered ? "/transactions" : "/transactions/new"}
            className="text-secondary underline"
          >
            {filtered ? "Clear filters" : "Add your first one"}
          </Link>
        </p>
      )}
      {[...days].map(([label, items]) => (
        <section key={label}>
          <h2 className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">{label}</h2>
          <ul className="list-card">
            {items.map((t) => (
              <TransactionLink
                key={t.id}
                t={t}
                href={`/transactions/${t.id}/edit${back}`}
                badges={
                  <>
                    {t.transferGroupId && (
                      <Badge className="bg-primary/20 text-secondary">
                        {!t.loanSourceId ? "Transfer" : t.amount < 0 ? "Loan interest" : "Loan payment"}
                      </Badge>
                    )}
                    {t.status === "pending_review" && (
                      <Badge className="bg-destructive/20 text-negative">Pending</Badge>
                    )}
                  </>
                }
              >
                {t.accountName}
                {also(t.categoryName)}
                {also(t.vendorName && t.description)}
              </TransactionLink>
            ))}
          </ul>
        </section>
      ))}

      {pages > 1 && (
        <nav className="flex items-center justify-between gap-3 text-sm" aria-label="Pages">
          {pageLink(page - 1, "Newer")}
          <span className="text-muted">
            Page {page} of {pages}
          </span>
          {pageLink(page + 1, "Older")}
        </nav>
      )}
    </Page>
  );
}
