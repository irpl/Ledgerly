// Server-only: spot a transaction that looks like it was already recorded.
import { prisma } from "@/lib/prisma";
import { localDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";

const WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

/** Describes a same-account, same-amount entry within 3 days, or null. */
export async function findPossibleDuplicate(t: {
  id?: string;
  accountId: string;
  amount: bigint;
  occurredAt: Date;
}): Promise<string | null> {
  const match = await prisma.transaction.findFirst({
    where: {
      accountId: t.accountId,
      amount: t.amount,
      occurredAt: {
        gte: new Date(t.occurredAt.getTime() - WINDOW_MS),
        lte: new Date(t.occurredAt.getTime() + WINDOW_MS),
      },
      ...(t.id ? { id: { not: t.id } } : {}),
    },
    include: { vendor: true, account: true },
    orderBy: { occurredAt: "desc" },
  });
  if (!match) return null;
  const name = match.vendor?.name ?? match.description ?? "no description";
  return `${formatMoney(match.amount, match.account.currency)} on ${localDate(match.occurredAt)} (${name})`;
}
