// Server-only account helpers (touch Prisma). Client-safe pieces live in
// account-shared.ts.
import type { z } from "zod";
import { prisma, userTransaction } from "@/lib/prisma";
import type { Account, LoanDetails, Prisma } from "@/generated/prisma/client";
import { AppError, found } from "@/lib/errors";
import { syncLoanPayments } from "@/lib/loan-links";
import type { AccountInput, accountPatch } from "@/lib/validation";

const INCLUDE = { loanDetails: true } as const;
const optionalNumber = (value: bigint | null) => (value === null ? null : Number(value));

export function toAccountDTO(account: Account & { loanDetails?: LoanDetails | null }) {
  const loan = account.loanDetails;
  return {
    id: account.id,
    name: account.name,
    type: account.type,
    currency: account.currency,
    openingBalance: Number(account.openingBalance),
    currentBalance: Number(account.currentBalance),
    creditLimit: optionalNumber(account.creditLimit),
    monthlyBudget: optionalNumber(account.monthlyBudget),
    color: account.color,
    icon: account.icon,
    archived: account.archived,
    createdAt: account.createdAt.toISOString(),
    loanDetails: loan
      ? {
          loanKind: loan.loanKind,
          originalPrincipal: Number(loan.originalPrincipal),
          interestRate: Number(loan.interestRate),
          termMonths: loan.termMonths,
          startDate: loan.startDate.toISOString(),
          monthlyPayment: Number(loan.monthlyPayment),
          monthlyBudget: optionalNumber(loan.monthlyBudget),
          lender: loan.lender,
          nextPaymentDate: loan.nextPaymentDate?.toISOString() ?? null,
        }
      : null,
  };
}

type Db = Prisma.TransactionClient;

export async function requireAccount(userId: string, id: string, db: Db = prisma) {
  const account = await db.account.findFirst({ where: { id, userId }, include: INCLUDE });
  return found(account, "account", id);
}

/** Only a card has a credit limit and a spending budget of its own. */
const cardFieldsFor = (type: Account["type"]) =>
  type === "credit_card" ? {} : { creditLimit: null, monthlyBudget: null };

const NEEDS_TERMS = "A loan account needs its loan terms and monthly payment.";

export async function createAccount(userId: string, { loanDetails, ...data }: AccountInput) {
  if (data.type === "loan" && !loanDetails) {
    throw new AppError(NEEDS_TERMS);
  }
  return prisma.account.create({
    data: {
      ...data,
      ...cardFieldsFor(data.type),
      userId,
      currentBalance: data.openingBalance,
      loanDetails: data.type === "loan" && loanDetails ? { create: loanDetails } : undefined,
    },
    include: INCLUDE,
  });
}

/** Change the given fields. A new type drops the loan or card details that no longer apply. */
export async function updateAccount(
  userId: string,
  id: string,
  { loanDetails, ...data }: z.output<typeof accountPatch>
) {
  return userTransaction(userId, async (tx) => {
    const existing = await requireAccount(userId, id, tx);
    const { type = existing.type, currency = existing.currency } = data;
    if (type !== "loan") {
      await tx.loanDetails.deleteMany({ where: { accountId: id } });
    } else if (loanDetails) {
      await tx.loanDetails.upsert({
        where: { accountId: id },
        update: loanDetails,
        create: { accountId: id, ...loanDetails },
      });
    } else if (existing.type !== "loan") {
      throw new AppError(NEEDS_TERMS);
    }
    await tx.account.update({ where: { id }, data: { ...data, ...cardFieldsFor(type) } });
    const touched = [id];
    if (type !== existing.type || currency !== existing.currency) {
      // Loan payments are mirrored only onto loans, in the same currency.
      const payments = {
        account: { userId },
        OR: [
          { accountId: id },
          { loanPayments: { some: { accountId: id } } },
          { category: { budgetLines: { some: { loanAccountId: id } } } },
          { category: { budgetLines: { some: { loanSplits: { some: { accountId: id } } } } } },
        ],
      };
      touched.push(...(await syncLoanPayments(tx, payments)));
    }
    if (type !== "loan") {
      await tx.budgetLineSplit.deleteMany({ where: { budgetLine: { loanAccountId: id } } });
      await tx.budgetLine.updateMany({
        where: { loanAccountId: id },
        data: { loanAccountId: null, loanLinkedFrom: null },
      });
    }
    await recomputeBalances(tx, touched);
    return tx.account.findUniqueOrThrow({ where: { id }, include: INCLUDE });
  });
}

/**
 * Refresh cached balances (opening + Σ confirmed transactions) inside the
 * caller's `userTransaction`, whose lock keeps two writes from missing each
 * other's rows. Not user-scoped: callers pass ids they already checked.
 */
export async function recomputeBalances(tx: Db, accountIds: string[]): Promise<void> {
  for (const id of new Set(accountIds)) {
    await tx.$executeRaw`
      UPDATE "Account" SET "currentBalance" = "openingBalance" + COALESCE((
        SELECT SUM("amount") FROM "Transaction"
        WHERE "accountId" = ${id} AND "status" = 'confirmed'
      ), 0)::bigint
      WHERE "id" = ${id}`;
  }
}
