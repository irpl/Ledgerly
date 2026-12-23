// Server-only budgeting helpers.
import type { Prisma } from "@/generated/prisma/client";
import { dateColumnToISO } from "@/lib/bills-shared";
import type { BudgetLineDTO, FrequencyValue, PaymentMethodValue } from "@/lib/budget-shared";

export const BUDGET_LINE_INCLUDE = {
  category: true,
  fundingAccount: true,
  loanAccount: true,
  loanSplits: { include: { account: true } },
} as const;

type BudgetLineWithRelations = Prisma.BudgetLineGetPayload<{
  include: typeof BUDGET_LINE_INCLUDE;
}>;

export function toBudgetLineDTO(line: BudgetLineWithRelations): BudgetLineDTO {
  return {
    id: line.id,
    name: line.name,
    categoryId: line.categoryId,
    categoryName: line.category.name,
    amount: Number(line.amount),
    frequency: line.frequency as FrequencyValue,
    paymentMethod: line.paymentMethod as PaymentMethodValue,
    fundingAccountId: line.fundingAccountId,
    fundingAccountName: line.fundingAccount.name,
    fundingAccountCurrency: line.fundingAccount.currency,
    normalizedMonthly: Number(line.normalizedMonthly),
    active: line.active,
    loanAccountId: line.loanAccountId,
    loanAccountName: line.loanAccount?.name ?? null,
    loanCountsPast: line.loanAccountId !== null && line.loanLinkedFrom === null,
    loanSplits: line.loanSplits.map((s) => ({
      accountId: s.accountId,
      accountName: s.account.name,
      amount: Number(s.amount),
    })),
    dueDate: line.dueDate ? dateColumnToISO(line.dueDate) : null,
    billMatch: line.billMatch,
  };
}
