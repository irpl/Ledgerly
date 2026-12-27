// Server-only transaction helpers.
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { containsText } from "@/lib/transaction-search";
import type { PossibleDuplicate } from "@/lib/transaction-shared";

export const TRANSACTION_INCLUDE = { account: true, category: true, vendor: true } as const;

type TransactionWithRelations = Prisma.TransactionGetPayload<{
  include: typeof TRANSACTION_INCLUDE;
}>;

export function toTransactionDTO(t: TransactionWithRelations) {
  return {
    id: t.id,
    accountId: t.accountId,
    accountName: t.account.name,
    accountCurrency: t.account.currency,
    /** Minor units, signed: out negative, in positive. */
    amount: Number(t.amount),
    occurredAt: t.occurredAt.toISOString(),
    categoryId: t.categoryId,
    categoryName: t.category?.name ?? null,
    vendorId: t.vendorId,
    vendorName: t.vendor?.name ?? null,
    description: t.description,
    notes: t.notes,
    source: t.source,
    status: t.status,
    transferGroupId: t.transferGroupId,
    /** Set on a loan payment mirrored from a loan-linked budget line's transaction. */
    loanSourceId: t.loanSourceId,
  };
}

/** What a transfer is called when the user doesn't name it. */
export function transferDescription(from: string, to: string): string {
  return `Transfer: ${from} → ${to}`;
}

/**
 * Upsert a vendor by case-insensitive name: bump usage, remember the
 * category last used with it. Returns the vendor id, or null for blank names.
 */
export async function upsertVendor(
  tx: Prisma.TransactionClient,
  userId: string,
  name: string | null | undefined,
  categoryId: string | null | undefined
): Promise<string | null> {
  const trimmed = name?.trim();
  if (!trimmed) return null;
  const key = { userId, nameNormalized: trimmed.toLowerCase() };
  const used = { lastUsedAt: new Date(), defaultCategoryId: categoryId || undefined };
  const vendor = await tx.vendor.upsert({
    where: { userId_nameNormalized: key },
    update: { ...used, usageCount: { increment: 1 } },
    create: { ...used, ...key, name: trimmed, usageCount: 1 },
  });
  return vendor.id;
}

/** Vendors whose name contains `search`, most used first. */
export function listVendors(userId: string, search: string | null | undefined, take: number) {
  const text = search?.trim();
  return prisma.vendor.findMany({
    where: { userId, name: text ? containsText(text) : undefined },
    include: {
      defaultCategory: { select: { name: true } },
      _count: { select: { transactions: true } },
    },
    orderBy: [{ usageCount: "desc" }, { lastUsedAt: "desc" }],
    take,
  });
}

const DUPLICATE_WINDOW_MS = 3 * 86_400_000;

/**
 * For each pending transaction, another one on the same account for the same
 * amount within three days: often the same purchase, typed in by hand before
 * the bank's email arrived. Keyed by the pending transaction's id.
 */
export async function possibleDuplicates(
  userId: string,
  pending: { id: string; accountId: string; amount: bigint; occurredAt: Date }[],
  db: Prisma.TransactionClient = prisma
): Promise<Map<string, PossibleDuplicate>> {
  const found = new Map<string, PossibleDuplicate>();
  if (pending.length === 0) return found;
  const near = (t: { occurredAt: Date }, ms: number) => new Date(t.occurredAt.getTime() + ms);
  const candidates = await db.transaction.findMany({
    where: {
      account: { userId },
      OR: pending.map((t) => ({
        accountId: t.accountId,
        amount: t.amount,
        occurredAt: { gte: near(t, -DUPLICATE_WINDOW_MS), lte: near(t, DUPLICATE_WINDOW_MS) },
      })),
    },
    include: { vendor: { select: { name: true } } },
    // Confirmed ones first: those are already in the balance.
    orderBy: [{ status: "asc" }, { occurredAt: "desc" }],
  });
  for (const t of pending) {
    const twin = candidates.find(
      (c) =>
        c.id !== t.id &&
        c.accountId === t.accountId &&
        c.amount === t.amount &&
        Math.abs(c.occurredAt.getTime() - t.occurredAt.getTime()) <= DUPLICATE_WINDOW_MS
    );
    if (twin) {
      found.set(t.id, {
        id: twin.id,
        name: twin.vendor?.name ?? twin.description ?? "a transaction",
        occurredAt: twin.occurredAt.toISOString(),
        status: twin.status,
      });
    }
  }
  return found;
}
