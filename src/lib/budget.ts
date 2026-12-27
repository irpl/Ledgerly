// Server-only: budget lines and the income plan, from the web API and MCP alike.
import type { Prisma } from "@/generated/prisma/client";
import { prisma, userTransaction } from "@/lib/prisma";
import { recomputeBalances, requireAccount } from "@/lib/accounts";
import { billFieldChanges } from "@/lib/bills";
import { dateColumnToISO } from "@/lib/bills-shared";
import {
  carryForward,
  lineState,
  recordBudgetLineDeletion,
  recordBudgetLineRevision,
  scheduleBudgetLineChange,
  unscheduleBudgetLineChange,
} from "@/lib/budget-history";
import { normalizedMonthly } from "@/lib/budget-shared";
import { requireCategory } from "@/lib/categories";
import { AppError, found } from "@/lib/errors";
import {
  checkLoanLink,
  checkLoanSplits,
  nextLoanLinkedFrom,
  syncLoanPayments,
} from "@/lib/loan-links";
import { resolveBudgetPeriod } from "@/lib/period";
import type { BudgetLineInput, IncomePlanInput } from "@/lib/validation";

export const BUDGET_LINE_INCLUDE = {
  category: true,
  fundingAccount: true,
  loanAccount: true,
  loanSplits: { include: { account: true }, orderBy: { account: { name: "asc" } } },
} as const satisfies Prisma.BudgetLineInclude;

type BudgetLineWithRelations = Prisma.BudgetLineGetPayload<{
  include: typeof BUDGET_LINE_INCLUDE;
}>;

/** Amounts are in minor units. */
export function toBudgetLineDTO(line: BudgetLineWithRelations) {
  return {
    id: line.id,
    name: line.name,
    categoryId: line.categoryId,
    categoryName: line.category.name,
    amount: Number(line.amount),
    frequency: line.frequency,
    paymentMethod: line.paymentMethod,
    fundingAccountId: line.fundingAccountId,
    fundingAccountName: line.fundingAccount.name,
    fundingAccountCurrency: line.fundingAccount.currency,
    normalizedMonthly: Number(line.normalizedMonthly),
    active: line.active,
    loanAccountId: line.loanAccountId,
    loanAccountName: line.loanAccount?.name ?? null,
    /** True when transactions from before the link was made count too. */
    loanCountsPast: line.loanAccountId !== null && line.loanLinkedFrom === null,
    /** How each payment is shared between accounts. Empty when all of it goes to the loan. */
    loanSplits: line.loanSplits.map(({ accountId, account, amount }) => ({
      accountId,
      accountName: account.name,
      amount: Number(amount),
    })),
    /** First due date ("YYYY-MM-DD"); later ones follow the frequency. null = not a bill. */
    dueDate: line.dueDate ? dateColumnToISO(line.dueDate) : null,
    /** Text a payment's vendor or description must contain to tick the bill off. */
    billMatch: line.billMatch,
  };
}

async function requireBudgetLine(tx: Prisma.TransactionClient, userId: string, id: string) {
  return found(await tx.budgetLine.findFirst({ where: { id, userId } }), "budget line", id);
}

/** After a line's loan link changed: re-mirror every transaction in these categories. */
export async function resyncLoanCategories(
  tx: Prisma.TransactionClient,
  userId: string,
  categoryIds: string[]
) {
  const where = { account: { userId }, categoryId: { in: categoryIds } };
  await recomputeBalances(tx, await syncLoanPayments(tx, where));
}

/** Check what a line is to point at. `checkLoanLink` checks the rest once it is saved. */
async function checkLine(
  tx: Prisma.TransactionClient,
  userId: string,
  { categoryId, fundingAccountId, loanAccountId, loanSplits }: Partial<BudgetLineInput>,
  line: { loanAccountId: string | null; fundingAccountId: string }
) {
  if (categoryId) await requireCategory(userId, categoryId, tx);
  if (fundingAccountId) await requireAccount(userId, fundingAccountId, tx);
  if (loanAccountId) {
    const loan = { id: loanAccountId, userId, type: "loan" as const };
    if (!(await tx.account.count({ where: loan }))) throw new AppError("Pick one of your loan accounts.");
  }
  if (loanSplits?.length) await checkLoanSplits(userId, line, loanSplits, tx);
}

/** Add a line now, or from a coming period: it is then paused until that begins. */
export async function createBudgetLine(userId: string, input: BudgetLineInput) {
  const { countPast, effectivePeriod, loanSplits = [], loanAccountId = null, ...data } = input;
  return userTransaction(userId, async (tx) => {
    await checkLine(tx, userId, input, { ...data, loanAccountId });
    const line = await tx.budgetLine.create({
      data: {
        ...data,
        userId,
        active: effectivePeriod ? false : data.active,
        normalizedMonthly: normalizedMonthly(Number(data.amount), data.frequency),
        loanAccountId,
        loanLinkedFrom: nextLoanLinkedFrom(null, loanAccountId, countPast),
        loanSplits: { create: loanSplits },
      },
      include: BUDGET_LINE_INCLUDE,
    });
    await recordBudgetLineRevision(tx, line);
    if (effectivePeriod) await scheduleBudgetLineChange(tx, line, { active: true }, effectivePeriod);
    await checkLoanLink(tx, userId, line.id);
    if (loanAccountId) await resyncLoanCategories(tx, userId, [line.categoryId]);
    return line;
  });
}

/**
 * Change the given fields, from the current budget period onward or from a coming one
 * (`effectivePeriod`). The returned line is as it is now.
 */
export async function updateBudgetLine(
  userId: string,
  id: string,
  input: Partial<BudgetLineInput>
) {
  const { countPast, effectivePeriod, loanSplits, ...data } = input;
  return userTransaction(userId, async (tx) => {
    const existing = await requireBudgetLine(tx, userId, id);
    const next = { ...existing, ...data };
    const { categoryId, amount, frequency, fundingAccountId, loanAccountId = null } = next;
    await checkLine(tx, userId, input, { loanAccountId, fundingAccountId });
    if (effectivePeriod) {
      const { loanAccountId: loan, dueDate, billMatch, ...changes } = data;
      if ([loan, dueDate, billMatch, countPast, loanSplits].some((value) => value !== undefined)) {
        throw new AppError("Loan and bill settings can only be changed from now.");
      }
      await scheduleBudgetLineChange(tx, existing, changes, effectivePeriod);
      await checkLoanLink(tx, userId, id);
      return tx.budgetLine.findUniqueOrThrow({ where: { id }, include: BUDGET_LINE_INCLUDE });
    }
    // A line moved to another loan loses the old loan's split.
    const splits = loanSplits ?? (loanAccountId === existing.loanAccountId ? undefined : []);
    const line = await tx.budgetLine.update({
      where: { id },
      data: {
        ...data,
        loanSplits: splits && { deleteMany: {}, create: splits },
        ...(await billFieldChanges(tx, existing, data)),
        normalizedMonthly: normalizedMonthly(Number(amount), frequency),
        loanLinkedFrom: nextLoanLinkedFrom(existing, loanAccountId, countPast),
      },
      include: BUDGET_LINE_INCLUDE,
    });
    await recordBudgetLineRevision(tx, line);
    await carryForward(tx, id, "", lineState(existing), lineState(line));
    await checkLoanLink(tx, userId, id);
    if (existing.loanAccountId || loanAccountId) {
      await resyncLoanCategories(tx, userId, [existing.categoryId, categoryId]);
    }
    return line;
  });
}

export async function deleteBudgetLine(userId: string, id: string) {
  return userTransaction(userId, async (tx) => {
    const existing = await requireBudgetLine(tx, userId, id);
    await recordBudgetLineDeletion(tx, existing);
    await tx.budgetLine.delete({ where: { id } });
    if (existing.loanAccountId) await resyncLoanCategories(tx, userId, [existing.categoryId]);
    return existing;
  });
}

/** Cancel the change to a line that was to start in `period`. */
export async function cancelScheduledChange(userId: string, id: string, period: string) {
  await userTransaction(userId, async (tx) =>
    unscheduleBudgetLineChange(tx, await requireBudgetLine(tx, userId, id), period)
  );
}

/**
 * Make the scheduled changes whose period has begun. Runs on every signed-in request, so
 * nothing ever reads last period's budget, and only takes the user's lock when one is due.
 */
export async function applyScheduledBudgetChanges(userId: string, budgetStartDay: number) {
  const { label } = resolveBudgetPeriod(budgetStartDay);
  const where = { userId, scheduled: true, effectivePeriod: { lte: label } };
  if ((await prisma.budgetLineRevision.count({ where })) === 0) return;
  await userTransaction(userId, async (tx) => {
    const due = await tx.budgetLineRevision.findMany({ where, orderBy: { effectivePeriod: "asc" } });
    for (const change of due) {
      const line = await requireBudgetLine(tx, userId, change.budgetLineId);
      const { fundingAccountId, ...state } = lineState(change);
      await billFieldChanges(tx, line, { frequency: state.frequency });
      await tx.budgetLine.update({
        where: { id: line.id },
        data: { ...state, fundingAccountId: fundingAccountId ?? undefined },
      });
      if (line.loanAccountId) {
        await resyncLoanCategories(tx, userId, [line.categoryId, change.categoryId]);
      }
    }
    await tx.budgetLineRevision.updateMany({ where, data: { scheduled: false } });
  });
}

// ---------- Income plan ----------

export const toIncomeDTO = (e: { id: string; label: string; monthlyAmount: bigint }) => ({
  id: e.id,
  label: e.label,
  monthlyAmount: Number(e.monthlyAmount),
});

export async function listIncomePlan(userId: string) {
  const entries = await prisma.incomePlan.findMany({
    where: { userId },
    orderBy: { label: "asc" },
  });
  return entries.map(toIncomeDTO);
}

export async function createIncomeEntry(userId: string, data: IncomePlanInput) {
  return toIncomeDTO(await prisma.incomePlan.create({ data: { ...data, userId } }));
}

async function requireIncomeEntry(userId: string, id: string) {
  const entry = await prisma.incomePlan.findFirst({ where: { id, userId } });
  return found(entry, "income plan entry", id);
}

export async function updateIncomeEntry(
  userId: string,
  id: string,
  data: Partial<IncomePlanInput>
) {
  await requireIncomeEntry(userId, id);
  return toIncomeDTO(await prisma.incomePlan.update({ where: { id }, data }));
}

export async function deleteIncomeEntry(userId: string, id: string) {
  await requireIncomeEntry(userId, id);
  return toIncomeDTO(await prisma.incomePlan.delete({ where: { id } }));
}
