// Server-only: budget lines linked to a loan account.
//
// A confirmed outflow in a loan-linked line's category also pays the loan down:
// a mirror payment (+amount) is written to the loan and kept in step with its
// source. The source stays ordinary spending, so Budget vs actual still counts
// it. The mirror carries its own transferGroupId, so every income/expense
// rollup (which already skips transfers) leaves it out and nothing is counted
// twice, while the Liabilities view counts it as a payment received.
import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { recomputeBalance } from "@/lib/accounts";
import { majorToMinor } from "@/lib/money";

/** Start of today in server-local time (the image sets TZ=America/Jamaica). */
export function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

type Posting = { accountId: string; amount: bigint; description: string };

/** One month's interest on what a loan owed just before a payment. 0 for anything but a loan with a rate. */
async function interestBefore(
  tx: Prisma.TransactionClient,
  account: { id: string; type: string; openingBalance: bigint; loanDetails: { interestRate: Prisma.Decimal } | null },
  before: Date
): Promise<bigint> {
  if (account.type !== "loan" || !account.loanDetails) return 0n;
  const sum = await tx.transaction.aggregate({
    where: { accountId: account.id, status: "confirmed", occurredAt: { lt: before } },
    _sum: { amount: true },
  });
  const owed = -(account.openingBalance + (sum._sum.amount ?? 0n));
  if (owed <= 0n) return 0n;
  // shortcut: every payment is taken as one month's; weigh by days if part payments become common.
  return BigInt(Math.round((Number(owed) * Number(account.loanDetails.interestRate)) / 1200));
}

/**
 * Rewrite the entries mirrored from one transaction so they match it as it
 * stands now. Safe to call after any write. Without splits the loan gets the
 * whole payment; with them each account gets its share, and loans are also
 * charged a month's interest so only the principal reduces what is owed.
 */
export async function syncLoanPayment(sourceId: string): Promise<void> {
  const touched = await prisma.$transaction(async (tx) => {
    // Two syncs of the same payment must not both write its mirrors.
    await tx.$queryRaw`SELECT "id" FROM "Transaction" WHERE "id" = ${sourceId} FOR UPDATE`;
    const source = await tx.transaction.findUnique({
      where: { id: sourceId },
      include: { account: true, loanPayments: { select: { accountId: true } } },
    });
    // Mirrors and transfer legs never spawn payments of their own.
    if (!source || source.loanSourceId || source.transferGroupId) return [];
    const hadMirrors = source.loanPayments.length > 0;

    const line =
      source.categoryId && source.status === "confirmed" && source.amount < 0n
        ? await tx.budgetLine.findFirst({
            where: {
              userId: source.account.userId,
              categoryId: source.categoryId,
              loanAccountId: { not: null },
            },
            include: {
              loanAccount: true,
              loanSplits: { include: { account: { include: { loanDetails: true } } } },
            },
          })
        : null;
    const qualifies =
      line !== null &&
      (line.loanLinkedFrom === null || source.occurredAt >= line.loanLinkedFrom) &&
      // A paused line makes no new payments but keeps the ones it already made;
      // resuming it re-syncs the category, so spending from the pause then counts.
      (line.active || hadMirrors);

    if (!hadMirrors && !qualifies) return [];
    await tx.transaction.deleteMany({ where: { loanSourceId: source.id } });

    const postings: Posting[] = [];
    if (qualifies) {
      const accepts = (a: { id: string; currency: string }) =>
        a.id !== source.accountId && a.currency === source.account.currency;
      const description = `Payment: ${line.name}`;
      if (line.loanSplits.length > 0) {
        for (const { account, amount } of line.loanSplits) {
          if (!accepts(account)) continue;
          postings.push({ accountId: account.id, amount, description });
          const interest = await interestBefore(tx, account, source.occurredAt);
          if (interest > 0n) {
            postings.push({ accountId: account.id, amount: -interest, description: `Interest: ${account.name}` });
          }
        }
      } else if (line.loanAccount && accepts(line.loanAccount)) {
        postings.push({ accountId: line.loanAccount.id, amount: -source.amount, description });
      }
      await tx.transaction.createMany({
        data: postings.map((p) => ({
          ...p,
          occurredAt: source.occurredAt,
          status: "confirmed" as const,
          source: "manual" as const,
          loanSourceId: source.id,
          transferGroupId: randomUUID(),
        })),
      });
    }
    return [...source.loanPayments, ...postings].map((m) => m.accountId);
  });
  for (const id of new Set(touched)) await recomputeBalance(id);
}

/**
 * Remove a transaction's mirrored entries before the transaction itself is
 * deleted. The foreign key would cascade anyway; this also refreshes the balances.
 */
export async function removeLoanPayment(sourceId: string): Promise<void> {
  const mirrors = await prisma.transaction.findMany({
    where: { loanSourceId: sourceId },
    select: { accountId: true },
  });
  await prisma.transaction.deleteMany({ where: { loanSourceId: sourceId } });
  for (const id of new Set(mirrors.map((m) => m.accountId))) await recomputeBalance(id);
}

/**
 * When spending starts counting toward the loan, for a line being saved.
 * `countPast` true counts everything already recorded (null); false counts from
 * today, or keeps the date the link was first made; omitted keeps what was set.
 */
export function nextLoanLinkedFrom(
  prev: { loanAccountId: string | null; loanLinkedFrom: Date | null } | null,
  loanAccountId: string | null,
  countPast?: boolean
): Date | null {
  if (!loanAccountId || countPast === true) return null;
  const sameLoan = prev !== null && prev.loanAccountId === loanAccountId;
  if (countPast === false) return (sameLoan && prev.loanLinkedFrom) || startOfToday();
  return sameLoan ? prev.loanLinkedFrom : startOfToday();
}

/** Re-sync every transaction in these categories, after a budget line's link changed. */
export async function resyncLoanCategories(
  userId: string,
  categoryIds: (string | null | undefined)[]
): Promise<void> {
  const ids = [...new Set(categoryIds.filter((id): id is string => !!id))];
  if (ids.length === 0) return;
  const sources = await prisma.transaction.findMany({
    where: {
      account: { userId },
      categoryId: { in: ids },
      loanSourceId: null,
      transferGroupId: null,
    },
    // Oldest first: a payment's interest depends on the ones before it.
    orderBy: { occurredAt: "asc" },
    select: { id: true },
  });
  for (const { id } of sources) await syncLoanPayment(id);

  // Mirrors whose line was unlinked or recategorised no longer have a matching source above.
  const orphans = await prisma.transaction.findMany({
    where: { account: { userId }, loanSource: { categoryId: { in: ids } } },
    select: { loanSourceId: true },
  });
  for (const { loanSourceId } of orphans) {
    if (loanSourceId) await syncLoanPayment(loanSourceId);
  }
}

/**
 * Check the rule that keeps "which line did this transaction mean" unambiguous:
 * a loan-linked budget line must be the only line using its category.
 * Returns an error message, or null when the line is fine.
 */
export async function loanLinkConflict(
  userId: string,
  line: { id?: string; categoryId: string; loanAccountId: string | null }
): Promise<string | null> {
  if (line.loanAccountId) {
    const loan = await prisma.account.findFirst({
      where: { id: line.loanAccountId, userId, type: "loan" },
    });
    if (!loan) return "Pick one of your loan accounts.";
  }
  const others = await prisma.budgetLine.findMany({
    where: {
      userId,
      categoryId: line.categoryId,
      ...(line.id ? { id: { not: line.id } } : {}),
      ...(line.loanAccountId ? {} : { loanAccountId: { not: null } }),
    },
    select: { name: true },
  });
  if (others.length === 0) return null;
  return line.loanAccountId
    ? `"${others[0].name}" already uses this category. A line that pays down a loan needs a category of its own.`
    : `This category belongs to "${others[0].name}", which pays down a loan. Pick another category.`;
}

export type SplitInput = { accountId: string; amount: number };

/** Check a line's splits. Returns an error message, or null when they are fine. */
export async function loanSplitError(
  userId: string,
  line: { loanAccountId: string | null; fundingAccountId: string },
  splits: SplitInput[]
): Promise<string | null> {
  if (splits.length === 0) return null;
  const ids = new Set(splits.map((s) => s.accountId));
  if (ids.size !== splits.length) return "Each account can only be in the split once.";
  if (!line.loanAccountId || !ids.has(line.loanAccountId)) return "The split must include the loan.";
  if (ids.has(line.fundingAccountId)) return "The split can't include the account that pays.";
  const accounts = await prisma.account.findMany({
    where: { userId, id: { in: [...ids, line.fundingAccountId] } },
    select: { currency: true },
  });
  if (accounts.length !== ids.size + 1) return "Pick your own accounts for the split.";
  if (new Set(accounts.map((a) => a.currency)).size > 1) return "Split accounts must share one currency.";
  return null;
}

/** Nested write that replaces a line's splits. A line moved to another loan loses its old ones. */
export function loanSplitsWrite(splits: SplitInput[] | undefined, loanChanged: boolean) {
  if (splits === undefined && !loanChanged) return undefined;
  return {
    deleteMany: {},
    create: (splits ?? []).map((s) => ({ accountId: s.accountId, amount: BigInt(majorToMinor(s.amount)) })),
  };
}
