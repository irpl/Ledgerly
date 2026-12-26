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
import { AppError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";

/** Start of today in server-local time (the image sets TZ=America/Jamaica). */
export function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Create, update or remove the loan payments mirrored from one user's matching
 * transactions, so each agrees with its source as it stands now. Safe to call
 * after any write. Returns the loan accounts whose balance the caller must then
 * recompute.
 */
export async function syncLoanPayments(
  tx: Prisma.TransactionClient,
  where: Prisma.TransactionWhereInput
): Promise<string[]> {
  const sources = await tx.transaction.findMany({
    // Mirrors and transfer legs never spawn payments of their own.
    where: { ...where, loanSourceId: null, transferGroupId: null },
    include: { account: true, loanPayment: true },
  });
  if (sources.length === 0) return [];
  const lines = await tx.budgetLine.findMany({
    where: { userId: sources[0].account.userId, loanAccountId: { not: null } },
    include: { loanAccount: true },
  });

  const touched: string[] = [];
  for (const source of sources) {
    const existing = source.loanPayment;
    const line = lines.find((l) => l.categoryId === source.categoryId);
    const loan = line?.loanAccount;
    if (existing) touched.push(existing.accountId);
    if (
      line &&
      loan?.type === "loan" &&
      source.status === "confirmed" &&
      source.amount < 0n &&
      loan.id !== source.accountId &&
      loan.currency === source.account.currency &&
      (line.loanLinkedFrom === null || source.occurredAt >= line.loanLinkedFrom) &&
      // A paused line makes no new payments but keeps the ones it already made;
      // resuming it re-syncs the category, so spending from the pause then counts.
      (line.active || existing)
    ) {
      const data = {
        accountId: loan.id,
        amount: -source.amount,
        occurredAt: source.occurredAt,
        description: `Payment: ${line.name}`,
      };
      await tx.transaction.upsert({
        where: { loanSourceId: source.id },
        update: data,
        create: { ...data, loanSourceId: source.id, transferGroupId: randomUUID() },
      });
      touched.push(loan.id);
    } else if (existing) {
      await tx.transaction.delete({ where: { id: existing.id } });
    }
  }
  return touched;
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

/**
 * Check the rule that keeps "which line did this transaction mean" unambiguous:
 * a loan-linked budget line must be the only line using its category.
 */
export async function checkLoanLink(
  userId: string,
  line: { id?: string; categoryId: string; loanAccountId: string | null },
  db: Prisma.TransactionClient = prisma
): Promise<void> {
  if (line.loanAccountId) {
    const loan = await db.account.findFirst({
      where: { id: line.loanAccountId, userId, type: "loan" },
    });
    if (!loan) throw new AppError("Pick one of your loan accounts.");
  }
  const other = await db.budgetLine.findFirst({
    where: {
      userId,
      categoryId: line.categoryId,
      id: { not: line.id },
      ...(line.loanAccountId ? {} : { loanAccountId: { not: null } }),
    },
    select: { name: true },
  });
  if (!other) return;
  throw new AppError(
    line.loanAccountId
      ? `"${other.name}" already uses this category. A line that pays down a loan needs a category of its own.`
      : `This category belongs to "${other.name}", which pays down a loan. Pick another category.`
  );
}
