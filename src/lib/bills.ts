// Server-only: bill reminders for budget lines that have a due date.
// Paid/unpaid is worked out on every read from the confirmed transactions and
// the user's manual ticks, so editing, recategorising or deleting a payment
// can never leave a stale "paid" flag behind. See bills-shared.ts for the rules.
import { prisma } from "@/lib/prisma";
import { localDate } from "@/lib/dates";
import type { FrequencyValue } from "@/lib/budget-shared";
import {
  billSchedule,
  dateColumnToISO,
  dayFromISO,
  isoFromDay,
  matchesBill,
  maxPeriodDays,
  MAX_DUE_LISTED,
  occurrence,
  type BillDTO,
} from "@/lib/bills-shared";

/** Every active budget line with a due date, with its paid/unpaid schedule. */
export async function getBills(userId: string, todayISO: string = localDate()): Promise<BillDTO[]> {
  const lines = await prisma.budgetLine.findMany({
    where: { userId, active: true, dueDate: { not: null } },
    include: { fundingAccount: { select: { currency: true } }, billMarks: true },
    orderBy: { name: "asc" },
  });
  if (lines.length === 0) return [];

  const matches = lines.flatMap((l) => (l.billMatch?.trim() ? [l.billMatch.trim()] : []));
  // Look back far enough to cover every line's first period.
  const earliest = Math.min(
    ...lines.map((l) => {
      const f = l.frequency as FrequencyValue;
      return occurrence(dayFromISO(dateColumnToISO(l.dueDate!)), f, -1) - maxPeriodDays(f);
    })
  );
  const payments =
    matches.length === 0
      ? []
      : await prisma.transaction.findMany({
          where: {
            account: { userId },
            status: "confirmed",
            amount: { lt: 0n },
            transferGroupId: null,
            loanSourceId: null,
            occurredAt: { gte: new Date(isoFromDay(earliest)) },
            OR: matches.flatMap((m) => [
              { vendor: { name: { contains: m, mode: "insensitive" as const } } },
              { description: { contains: m, mode: "insensitive" as const } },
            ]),
          },
          select: {
            id: true,
            occurredAt: true,
            description: true,
            vendor: { select: { name: true } },
          },
        });

  // Each payment pays one bill: the line whose match text is longest among those
  // it contains, so "JPS Solar" wins over "JPS" for a JPS Solar payment.
  const ownerOf = new Map<string, string>();
  for (const p of payments) {
    let best: { id: string; len: number } | null = null;
    for (const line of lines) {
      const match = line.billMatch?.trim();
      if (!match || !matchesBill(match, { vendorName: p.vendor?.name, description: p.description })) continue;
      if (!best || match.length > best.len) best = { id: line.id, len: match.length };
    }
    if (best) ownerOf.set(p.id, best.id);
  }

  const today = dayFromISO(todayISO);
  return lines.map((line) => {
    const frequency = line.frequency as FrequencyValue;
    const match = line.billMatch?.trim() || null;
    const own = payments.filter((p) => ownerOf.get(p.id) === line.id);
    const schedule = billSchedule({
      firstDay: dayFromISO(dateColumnToISO(line.dueDate!)),
      frequency,
      payments: own.map((p) => ({ id: p.id, day: dayFromISO(localDate(p.occurredAt)) })),
      marks: line.billMarks.map((m) => dayFromISO(dateColumnToISO(m.dueDate))),
      today,
    });
    const paid = schedule.occurrences.filter(
      (o) => o.paidBy !== null && o.day < schedule.nextUnpaid
    );
    const last = paid.length > 0 ? paid[paid.length - 1] : null;
    const lastTx = last && last.paidBy !== "mark" ? own.find((p) => p.id === last.paidBy) : null;
    return {
      budgetLineId: line.id,
      name: line.name,
      amount: Number(line.amount),
      currency: line.fundingAccount.currency,
      frequency,
      billMatch: match,
      nextUnpaid: isoFromDay(schedule.nextUnpaid),
      due: schedule.due
        .slice(-MAX_DUE_LISTED)
        .map((d) => ({ date: isoFromDay(d.day), overdue: d.overdue })),
      dueCount: schedule.due.length,
      lastPaid: last
        ? {
            date: isoFromDay(last.day),
            byMark: last.paidBy === "mark",
            paidOn: lastTx ? localDate(lastTx.occurredAt) : null,
          }
        : null,
    };
  });
}

/** How many bills need attention right now (any date overdue or due within the lead days). */
export async function billsDueCount(userId: string): Promise<number> {
  const bills = await getBills(userId);
  return bills.filter((b) => b.dueCount > 0).length;
}

/**
 * Data for a budget-line update that keeps bill fields consistent: a changed
 * schedule drops the old manual ticks (they belong to dates that no longer
 * exist and could resurface), and clearing the due date clears the match text.
 */
export async function billFieldChanges(
  existing: { id: string; dueDate: Date | null; frequency: string; billMatch: string | null },
  next: { dueDate?: Date | null; frequency?: string; billMatch?: string | null }
): Promise<{ dueDate?: Date | null; billMatch?: string | null }> {
  const dueDate = next.dueDate === undefined ? existing.dueDate : next.dueDate;
  const scheduleChanged =
    (next.dueDate !== undefined && next.dueDate?.getTime() !== existing.dueDate?.getTime()) ||
    (next.frequency !== undefined && next.frequency !== existing.frequency);
  if (scheduleChanged) await prisma.billMark.deleteMany({ where: { budgetLineId: existing.id } });
  return {
    dueDate: next.dueDate,
    billMatch: dueDate === null ? null : next.billMatch,
  };
}

/** True when `iso` is one of the line's due dates. */
export function isDueDateOf(
  line: { dueDate: Date | null; frequency: string },
  iso: string
): boolean {
  if (!line.dueDate) return false;
  const first = dayFromISO(dateColumnToISO(line.dueDate));
  const target = dayFromISO(iso);
  const f = line.frequency as FrequencyValue;
  for (let k = 0; k < 5000; k++) {
    const d = occurrence(first, f, k);
    if (d === target) return true;
    if (d > target) return false;
  }
  return false;
}
