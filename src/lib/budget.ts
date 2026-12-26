// Server-only: budget lines and the income plan, from the web API and MCP alike.
import type { Prisma } from "@/generated/prisma/client";
import { prisma, userTransaction } from "@/lib/prisma";
import { recomputeBalances, requireAccount } from "@/lib/accounts";
import { billFieldChanges } from "@/lib/bills";
import { dateColumnToISO } from "@/lib/bills-shared";
import { recordBudgetLineDeletion, recordBudgetLineRevision } from "@/lib/budget-history";
import { normalizedMonthly } from "@/lib/budget-shared";
import { requireCategory } from "@/lib/categories";
import { found } from "@/lib/errors";
import { checkLoanLink, nextLoanLinkedFrom, syncLoanPayments } from "@/lib/loan-links";
import type { BudgetLineInput, IncomePlanInput } from "@/lib/validation";

export const BUDGET_LINE_INCLUDE = {
  category: true,
  fundingAccount: true,
  loanAccount: true,
} as const;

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

async function checkLine(
  tx: Prisma.TransactionClient,
  userId: string,
  { categoryId, fundingAccountId }: Partial<BudgetLineInput>,
  line: { id?: string; categoryId: string; loanAccountId: string | null }
) {
  if (categoryId) await requireCategory(userId, categoryId, tx);
  if (fundingAccountId) await requireAccount(userId, fundingAccountId, tx);
  await checkLoanLink(userId, line, tx);
}

export async function createBudgetLine(userId: string, input: BudgetLineInput) {
  const { countPast, loanAccountId = null, ...data } = input;
  return userTransaction(userId, async (tx) => {
    await checkLine(tx, userId, input, { categoryId: data.categoryId, loanAccountId });
    const line = await tx.budgetLine.create({
      data: {
        ...data,
        userId,
        normalizedMonthly: normalizedMonthly(Number(data.amount), data.frequency),
        loanAccountId,
        loanLinkedFrom: nextLoanLinkedFrom(null, loanAccountId, countPast),
      },
      include: BUDGET_LINE_INCLUDE,
    });
    await recordBudgetLineRevision(tx, line);
    if (loanAccountId) await resyncLoanCategories(tx, userId, [line.categoryId]);
    return line;
  });
}

/** Change the given fields, from the current budget period onward. */
export async function updateBudgetLine(
  userId: string,
  id: string,
  input: Partial<BudgetLineInput>
) {
  const { countPast, ...data } = input;
  return userTransaction(userId, async (tx) => {
    const existing = await requireBudgetLine(tx, userId, id);
    const { categoryId, amount, frequency, loanAccountId = null } = { ...existing, ...data };
    await checkLine(tx, userId, input, { id, categoryId, loanAccountId });
    const line = await tx.budgetLine.update({
      where: { id },
      data: {
        ...data,
        ...(await billFieldChanges(tx, existing, data)),
        normalizedMonthly: normalizedMonthly(Number(amount), frequency),
        loanLinkedFrom: nextLoanLinkedFrom(existing, loanAccountId, countPast),
      },
      include: BUDGET_LINE_INCLUDE,
    });
    await recordBudgetLineRevision(tx, line);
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
