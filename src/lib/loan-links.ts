// Server-only: budget lines linked to a loan account.
//
// A confirmed outflow in a loan-linked line's category also pays the loan down:
// a mirror payment (+amount) is written to the loan and kept in step with its
// source. The source stays ordinary spending, so Budget vs actual still counts
// it. The mirror carries its own transferGroupId, so every income/expense
// rollup (which already skips transfers) leaves it out and nothing is counted
// twice, while the Liabilities view counts it as a payment received.
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { recomputeBalance } from "@/lib/accounts";

/** Start of today in server-local time (the image sets TZ=America/Jamaica). */
export function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Create, update or remove the loan payment mirrored from one transaction so
 * it matches the transaction as it stands now. Safe to call after any write.
 */
export async function syncLoanPayment(sourceId: string): Promise<void> {
  const source = await prisma.transaction.findUnique({
    where: { id: sourceId },
    include: { account: true, loanPayment: true },
  });
  // Mirrors and transfer legs never spawn payments of their own.
  if (!source || source.loanSourceId || source.transferGroupId) return;
  const existing = source.loanPayment;

  const line =
    source.categoryId && source.status === "confirmed" && source.amount < 0n
      ? await prisma.budgetLine.findFirst({
          where: {
            userId: source.account.userId,
            categoryId: source.categoryId,
            loanAccountId: { not: null },
          },
          include: { loanAccount: true },
        })
      : null;
  const loan = line?.loanAccount ?? null;
  const qualifies =
    line !== null &&
    loan !== null &&
    loan.id !== source.accountId &&
    loan.currency === source.account.currency &&
    (line.loanLinkedFrom === null || source.occurredAt >= line.loanLinkedFrom) &&
    // A paused line makes no new payments but keeps the ones it already made;
    // resuming it re-syncs the category, so spending from the pause then counts.
    (line.active || existing !== null);

  if (qualifies) {
    const data = {
      accountId: loan.id,
      amount: -source.amount,
      occurredAt: source.occurredAt,
      description: `Payment: ${line.name}`,
      status: "confirmed" as const,
    };
    if (existing) {
      await prisma.transaction.update({ where: { id: existing.id }, data });
    } else {
      await prisma.transaction.create({
        data: { ...data, source: "manual", loanSourceId: source.id, transferGroupId: randomUUID() },
      });
    }
    await recomputeBalance(loan.id);
    if (existing && existing.accountId !== loan.id) await recomputeBalance(existing.accountId);
  } else if (existing) {
    await prisma.transaction.delete({ where: { id: existing.id } });
    await recomputeBalance(existing.accountId);
  }
}

/**
 * Remove a transaction's mirrored loan payment before the transaction itself is
 * deleted. The foreign key would cascade anyway; this also refreshes the loan balance.
 */
export async function removeLoanPayment(sourceId: string): Promise<void> {
  const mirror = await prisma.transaction.findUnique({ where: { loanSourceId: sourceId } });
  if (!mirror) return;
  await prisma.transaction.delete({ where: { id: mirror.id } });
  await recomputeBalance(mirror.accountId);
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
