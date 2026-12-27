// Server-only: the one place transaction filters become a query, shared by the
// Transactions page and the MCP list_transactions tool.
import type { Prisma } from "@/generated/prisma/client";
import { localDayStart } from "@/lib/dates";
import { prisma } from "@/lib/prisma";

export type TransactionFilters = {
  accountId?: string;
  /** Only accounts in this currency. */
  currency?: string;
  /** A category id, or null for transactions without one. */
  categoryId?: string | null;
  direction?: "out" | "in";
  /** Money out, and money back in an expense category (a refund), which lowers spending. */
  spending?: boolean;
  status?: "confirmed" | "pending_review";
  source?: "manual" | "email";
  from?: Date;
  /** Exclusive. */
  to?: Date;
  /** Case-insensitive match on vendor, description or notes. */
  search?: string;
  excludeTransfers?: boolean;
};

/** Case-insensitive "contains". Prisma leaves %, _ and \ as they are, and those are wildcards. */
export const containsText = (text: string) => ({
  contains: text.replace(/[\\%_]/g, "\\$&"),
  mode: "insensitive" as const,
});

export function transactionWhere(
  userId: string,
  f: TransactionFilters
): Prisma.TransactionWhereInput {
  const contains = f.search ? containsText(f.search) : null;
  return {
    account: { userId, currency: f.currency },
    accountId: f.accountId,
    categoryId: f.categoryId,
    status: f.status,
    source: f.source,
    amount: f.direction && (f.direction === "out" ? { lt: 0 } : { gt: 0 }),
    occurredAt: f.from || f.to ? { gte: f.from, lt: f.to } : undefined,
    // A transfer has nothing to categorise, so "no category" never means one.
    ...(f.excludeTransfers || f.categoryId === null ? { transferGroupId: null } : {}),
    AND: f.spending ? { OR: [{ amount: { lt: 0 } }, { category: { kind: "expense" } }] } : undefined,
    ...(contains
      ? { OR: [{ description: contains }, { notes: contains }, { vendor: { name: contains } }] }
      : {}),
  };
}

export type CurrencyTotals = { currency: string; in: number; out: number; count: number };

/** In/out sums (positive minor units) over every match, kept apart by currency. */
export async function transactionTotals(
  where: Prisma.TransactionWhereInput
): Promise<CurrencyTotals[]> {
  const sums = (amount: Prisma.BigIntFilter) =>
    prisma.transaction.groupBy({
      by: ["accountId"],
      where: { AND: [where, { amount }] },
      _sum: { amount: true },
      _count: { _all: true },
    });
  const [outs, ins] = await Promise.all([sums({ lt: 0n }), sums({ gte: 0n })]);
  const accounts = await prisma.account.findMany({
    where: { id: { in: [...outs, ...ins].map((r) => r.accountId) } },
    select: { id: true, currency: true },
  });
  const currencyOf = new Map(accounts.map((a) => [a.id, a.currency]));
  const totals = new Map<string, CurrencyTotals>();
  for (const [key, rows] of [["out", outs], ["in", ins]] as const) {
    for (const row of rows) {
      const currency = currencyOf.get(row.accountId)!;
      const t = totals.get(currency) ?? { currency, in: 0, out: 0, count: 0 };
      t[key] += Math.abs(Number(row._sum.amount ?? 0n));
      t.count += row._count._all;
      totals.set(currency, t);
    }
  }
  return [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

/** The Transactions page's URL parameters. */
const SEARCH_PARAMS = ["q", "account", "currency", "category", "direction", "status", "from", "to"] as const;
export type SearchParams = Partial<Record<(typeof SEARCH_PARAMS)[number], string>>;

/** Keep only the known, filled-in parameters of a URL. */
export function cleanSearchParams(raw: Record<string, string | string[] | undefined>): SearchParams {
  const params: SearchParams = {};
  for (const key of SEARCH_PARAMS) {
    const value = [raw[key]].flat()[0]?.trim();
    if (value) params[key] = value;
  }
  return params;
}

/** URL parameters → filters. A value that makes no sense is ignored, not an error. */
export function filtersFromParams(p: SearchParams): TransactionFilters {
  return {
    search: p.q,
    accountId: p.account,
    currency: p.currency,
    categoryId: p.category === "none" ? null : p.category,
    direction: p.direction === "out" || p.direction === "in" ? p.direction : undefined,
    status: p.status === "confirmed" || p.status === "pending_review" ? p.status : undefined,
    from: (p.from && localDayStart(p.from)) || undefined,
    // `to` is the last day included, so the query stops at the next midnight.
    to: (p.to && localDayStart(p.to, 1)) || undefined,
  };
}
