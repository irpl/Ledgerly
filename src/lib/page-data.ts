// Server-only: queries and lookups that several pages share.
import type { Prisma } from "@/generated/prisma/client";
import { toAccountDTO } from "@/lib/accounts";
import { localDate } from "@/lib/dates";
import {
  MAX_PERIODS_AHEAD,
  parseBudgetPeriodLabel,
  resolveBudgetPeriod,
  shiftBudgetPeriod,
} from "@/lib/period";
import { prisma } from "@/lib/prisma";
import { listVendors } from "@/lib/transactions";

/** The user's accounts, open ones first; without the archived ones unless `where` says otherwise. */
export async function loadAccounts(
  userId: string,
  where: Prisma.AccountWhereInput = { archived: false }
) {
  const rows = await prisma.account.findMany({
    where: { ...where, userId },
    include: { loanDetails: true },
    orderBy: [{ archived: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(toAccountDTO);
}

export async function loadCategories(
  userId: string,
  orderBy: Prisma.CategoryOrderByWithRelationInput[] = [{ kind: "asc" }, { name: "asc" }]
) {
  const rows = await prisma.category.findMany({
    where: { userId },
    orderBy,
    include: { _count: { select: { transactions: true } } },
  });
  return rows.map(({ _count, ...c }) => ({
    id: c.id,
    name: c.name,
    kind: c.kind,
    parentId: c.parentId,
    color: c.color,
    icon: c.icon,
    isDefault: c.isDefault,
    transactionCount: _count.transactions,
  }));
}

/** Vendors to suggest, most used first. */
export async function loadVendors(userId: string) {
  const vendors = await listVendors(userId, null, 1000);
  return vendors.map(({ id, name, defaultCategoryId }) => ({ id, name, defaultCategoryId }));
}

export async function budgetStartDay(userId: string): Promise<number> {
  // The period anchor is per-user (Settings → Budget period); 1 = calendar months.
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { budgetStartDay: true },
  });
  return user.budgetStartDay;
}

/** The budget period a page's `month` parameter asks for, or the current one. */
export async function budgetPeriod(userId: string, month: string | undefined) {
  const startDay = await budgetStartDay(userId);
  const current = resolveBudgetPeriod(startDay);
  const period = (month && parseBudgetPeriodLabel(month, startDay)) || current;
  return {
    ...period,
    startDay,
    current: current.label,
    /** The furthest one ahead that can be planned. */
    last: shiftBudgetPeriod(current.label, MAX_PERIODS_AHEAD),
    isPast: period.label < current.label,
  };
}

/**
 * The Transactions page's filter for an expense category's spending in [start, end), in one
 * currency: money back counts too. Any other category also needs `direction=out`.
 */
export function spendingQuery({ start, end }: { start: Date; end: Date }, currency: string): string {
  const lastDay = new Date(end);
  lastDay.setDate(lastDay.getDate() - 1);
  const dates = `from=${localDate(start)}&to=${localDate(lastDay)}`;
  return `status=confirmed&currency=${currency}&${dates}`;
}
