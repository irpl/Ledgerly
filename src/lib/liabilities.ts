// Server-only: shared loans + credit-card liability view (§5.7).
import { prisma } from "@/lib/prisma";
import { LIABILITY_TYPES, type AccountDTO } from "@/lib/account-shared";
import { loadAccounts } from "@/lib/page-data";
import { resolvePeriod } from "@/lib/period";

export type LiabilityRow = {
  account: AccountDTO;
  /** Planned monthly amount (minor units): card budget, or loan budget falling back to the loan's monthly payment. */
  budget: number | null;
  /** This month's activity (minor units, positive): card purchases, or loan payments received. */
  spent: number;
  /** budget − spent; null when no budget is set. */
  remaining: number | null;
};

export async function getLiabilityRows(userId: string): Promise<LiabilityRow[]> {
  const { start, end } = resolvePeriod("this-month");

  const accounts = await loadAccounts(userId, { archived: false, type: { in: LIABILITY_TYPES } });

  return Promise.all(
    accounts.map(async (account) => {
      const isLoan = account.type === "loan";

      // Cards: what was charged this month (purchases, not transfer payments).
      // Loans: what was paid in this month (transfers/payments into the loan).
      const agg = await prisma.transaction.aggregate({
        where: {
          accountId: account.id,
          status: "confirmed",
          occurredAt: { gte: start, lt: end },
          amount: isLoan ? { gt: 0 } : { lt: 0 },
          ...(isLoan ? {} : { transferGroupId: null }),
        },
        _sum: { amount: true },
      });
      const spent = Math.abs(Number(agg._sum.amount ?? 0n));

      const budget = isLoan
        ? account.loanDetails?.monthlyBudget ?? account.loanDetails?.monthlyPayment ?? null
        : account.monthlyBudget;

      return {
        account,
        budget,
        spent,
        remaining: budget === null ? null : budget - spent,
      };
    })
  );
}
