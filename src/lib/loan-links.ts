// Server-only: budget lines linked to a loan account.
//
// A confirmed outflow in a loan-linked line's category also pays the loan down:
// a mirror payment (+amount) is written to the loan and kept in step with its
// source. A line can split its payments instead: each account then gets a set
// amount, and a loan is also charged a month's interest. The source stays ordinary spending, so Budget vs actual still counts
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

type SplitAccount = Prisma.AccountGetPayload<{ include: { loanDetails: true } }>;

/** One month's interest on what a loan with a rate owed just before `date`. */
async function interestBefore(tx: Prisma.TransactionClient, account: SplitAccount, date: Date) {
  if (account.type !== "loan" || !account.loanDetails) return 0n;
  const { _sum } = await tx.transaction.aggregate({
    where: { accountId: account.id, status: "confirmed", occurredAt: { lt: date } },
    _sum: { amount: true },
  });
  const owed = -Number(account.openingBalance + (_sum.amount ?? 0n));
  // shortcut: every payment counts as one month's, and one recorded late doesn't change the
  // interest of those after it; weigh by days and redo the later ones if that starts to matter.
  return BigInt(Math.max(0, Math.round((owed * Number(account.loanDetails.interestRate)) / 1200)));
}

/**
 * Rewrite what is mirrored from one user's matching transactions, so it agrees with
 * each source as it stands now. Safe to call after any write. Returns the accounts
 * whose balance the caller must then recompute.
 */
export async function syncLoanPayments(
  tx: Prisma.TransactionClient,
  where: Prisma.TransactionWhereInput
): Promise<string[]> {
  const sources = await tx.transaction.findMany({
    // Mirrors and transfer legs never spawn payments of their own.
    where: { ...where, loanSourceId: null, transferGroupId: null },
    include: { account: true, loanPayments: { select: { accountId: true } } },
    // Oldest first: a payment's interest depends on the ones before it.
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
  });
  if (sources.length === 0) return [];
  const lines = await tx.budgetLine.findMany({
    where: { userId: sources[0].account.userId, loanAccountId: { not: null } },
    include: {
      loanAccount: true,
      loanSplits: { include: { account: { include: { loanDetails: true } } } },
    },
  });

  const touched: string[] = [];
  for (const source of sources) {
    const existing = source.loanPayments;
    const line = lines.find((l) => l.categoryId === source.categoryId);
    const pays =
      line?.loanAccount?.type === "loan" &&
      source.status === "confirmed" &&
      source.amount < 0n &&
      (line.loanLinkedFrom === null || source.occurredAt >= line.loanLinkedFrom) &&
      // A paused line makes no new payments but keeps the ones it already made;
      // resuming it re-syncs the category, so spending from the pause then counts.
      (line.active || existing.length > 0);
    if (!pays && existing.length === 0) continue;

    await tx.transaction.deleteMany({ where: { loanSourceId: source.id } });
    const mirror = async (
      account: { id: string; currency: string },
      amount: bigint,
      description: string
    ) => {
      if (account.id === source.accountId || account.currency !== source.account.currency) return;
      const { id: loanSourceId, occurredAt } = source;
      const entry = { accountId: account.id, amount, description, occurredAt, loanSourceId };
      await tx.transaction.create({ data: { ...entry, transferGroupId: randomUUID() } });
      touched.push(account.id);
    };
    if (pays) {
      const payment = `Payment: ${line.name}`;
      if (line.loanSplits.length === 0) await mirror(line.loanAccount!, -source.amount, payment);
      for (const { account, amount } of line.loanSplits) {
        const interest = await interestBefore(tx, account, source.occurredAt);
        await mirror(account, amount, payment);
        if (interest > 0n) await mirror(account, -interest, `Interest: ${account.name}`);
      }
    }
    touched.push(...existing.map((payment) => payment.accountId));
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

/** Check how a line shares its payments out between accounts. */
export async function checkLoanSplits(
  userId: string,
  line: { loanAccountId: string | null; fundingAccountId: string },
  splits: { accountId: string }[],
  db: Prisma.TransactionClient = prisma
): Promise<void> {
  const ids = new Set(splits.map((split) => split.accountId));
  if (ids.size !== splits.length) throw new AppError("Each account can only be in the split once.");
  if (!line.loanAccountId || !ids.has(line.loanAccountId)) {
    throw new AppError("The split must include the loan.");
  }
  if (ids.has(line.fundingAccountId)) {
    throw new AppError("The split can't include the account that pays.");
  }
  ids.add(line.fundingAccountId);
  const accounts = await db.account.findMany({
    where: { userId, id: { in: [...ids] } },
    select: { currency: true },
  });
  if (accounts.length !== ids.size) throw new AppError("Pick your own accounts for the split.");
  if (new Set(accounts.map((account) => account.currency)).size > 1) {
    throw new AppError("Split accounts must share one currency.");
  }
}
