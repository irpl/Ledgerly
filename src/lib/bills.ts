// Server-only: bill reminders for budget lines that have a due date.
// Paid/unpaid is worked out on every read from the confirmed transactions and
// the user's manual ticks, so editing, recategorising or deleting a payment
// can never leave a stale "paid" flag behind. See bills-shared.ts for the rules.
import { cache } from "react";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { AppError, found } from "@/lib/errors";
import { localDate } from "@/lib/dates";
import { containsText } from "@/lib/transaction-search";
import type { FrequencyValue } from "@/lib/budget-shared";
import {
  billSchedule,
  dateColumnToISO,
  dayFromISO,
  isoFromDay,
  isoToDateColumn,
  matchesBill,
  maxPeriodDays,
  MAX_DUE_LISTED,
  nextScheduled,
  occurrence,
  type BillDTO,
} from "@/lib/bills-shared";

/**
 * Every active budget line with a due date, with its paid/unpaid schedule. Worked out
 * once per page: the nav badge and the dashboard's Bills card both ask for it.
 */
export const getBills = cache(async (userId: string, todayISO: string) => {
  const lines = await prisma.budgetLine.findMany({
    where: { userId, active: true, dueDate: { not: null } },
    include: { fundingAccount: { select: { currency: true } }, billMarks: true },
    orderBy: { name: "asc" },
  });
  if (lines.length === 0) return [];

  const matches = lines.flatMap((l) => l.billMatch?.trim() || []);
  // Look back far enough to cover every line's first period.
  const firstDay = (line: (typeof lines)[number]) => dayFromISO(dateColumnToISO(line.dueDate!));
  const earliest = Math.min(
    ...lines.map((l) => occurrence(firstDay(l), l.frequency, -1) - maxPeriodDays(l.frequency))
  );
  const containsAny = matches.map(containsText);
  // Looked up on their own: as a join in the query below they make it twice as slow.
  const vendors = await prisma.vendor.findMany({
    where: { userId, OR: containsAny.map((name) => ({ name })) },
    select: { id: true },
  });
  const payments = await prisma.transaction.findMany({
    where: {
      account: { userId },
      status: "confirmed",
      amount: { lt: 0n },
      transferGroupId: null,
      loanSourceId: null,
      occurredAt: { gte: new Date(isoFromDay(earliest)) },
      OR: [
        { vendorId: { in: vendors.map((v) => v.id) } },
        ...containsAny.map((description) => ({ description })),
      ],
    },
    select: { id: true, occurredAt: true, description: true, vendor: { select: { name: true } } },
  });

  // Each payment pays one bill: the line whose match text is longest among those
  // it contains, so "JPS Solar" wins over "JPS" for a JPS Solar payment.
  const length = (line: (typeof lines)[number]) => line.billMatch?.trim().length ?? 0;
  const byLongestMatch = lines.toSorted((a, b) => length(b) - length(a));
  const ownerOf = new Map(
    payments.map((p) => {
      const names = { vendorName: p.vendor?.name, description: p.description };
      return [p.id, byLongestMatch.find((line) => matchesBill(line.billMatch ?? "", names))?.id];
    })
  );

  const today = dayFromISO(todayISO);
  return lines.map((line): BillDTO => {
    const own = payments.filter((p) => ownerOf.get(p.id) === line.id);
    const schedule = billSchedule({
      firstDay: firstDay(line),
      frequency: line.frequency,
      payments: own.map((p) => ({ id: p.id, day: dayFromISO(localDate(p.occurredAt)) })),
      marks: line.billMarks.map((m) => dayFromISO(dateColumnToISO(m.dueDate))),
      today,
    });
    const nextUnpaid = isoFromDay(schedule.nextUnpaid);
    const paid = schedule.occurrences
      .filter((o) => o.paidBy !== null)
      .map((o) => {
        const payment = own.find((p) => p.id === o.paidBy);
        return {
          date: isoFromDay(o.day),
          byMark: o.paidBy === "mark",
          paidOn: payment ? localDate(payment.occurredAt) : null,
        };
      });
    return {
      budgetLineId: line.id,
      name: line.name,
      amount: Number(line.amount),
      currency: line.fundingAccount.currency,
      frequency: line.frequency,
      billMatch: line.billMatch?.trim() || null,
      nextUnpaid,
      due: schedule.due
        .slice(-MAX_DUE_LISTED)
        .map((d) => ({ date: isoFromDay(d.day), overdue: d.overdue })),
      dueCount: schedule.due.length,
      lastPaid: paid.findLast((p) => p.date < nextUnpaid) ?? null,
      firstDue: dateColumnToISO(line.dueDate!),
      paid,
    };
  });
});

/** How many bills need attention right now (any date overdue or due within the lead days). */
export async function billsDueCount(userId: string, today = localDate()): Promise<number> {
  const bills = await getBills(userId, today);
  return bills.filter((b) => b.dueCount > 0).length;
}

/**
 * Data for a budget-line update that keeps bill fields consistent: a changed
 * schedule drops the old manual ticks (they belong to dates that no longer
 * exist and could resurface), and clearing the due date clears the match text.
 */
export async function billFieldChanges(
  tx: Prisma.TransactionClient,
  existing: { id: string; dueDate: Date | null; frequency: string; billMatch: string | null },
  next: { dueDate?: Date | null; frequency?: string; billMatch?: string | null }
): Promise<{ dueDate?: Date | null; billMatch?: string | null }> {
  const { dueDate = existing.dueDate, frequency = existing.frequency } = next;
  if (dueDate?.getTime() !== existing.dueDate?.getTime() || frequency !== existing.frequency) {
    await tx.billMark.deleteMany({ where: { budgetLineId: existing.id } });
  }
  return { dueDate: next.dueDate, billMatch: dueDate === null ? null : next.billMatch };
}

/** True when `iso` is one of the line's due dates. */
export function isDueDateOf(
  line: { dueDate: Date | null; frequency: FrequencyValue },
  iso: string
): boolean {
  if (!line.dueDate) return false;
  const day = dayFromISO(iso);
  return nextScheduled(dayFromISO(dateColumnToISO(line.dueDate)), line.frequency, day) === day;
}

/** Tick one of a bill's due dates off by hand ("Mark paid"), or undo that tick. */
export async function setBillPaid(userId: string, id: string, iso: string, paid: boolean) {
  const line = found(await prisma.budgetLine.findFirst({ where: { id, userId } }), "budget line", id);
  if (!isDueDateOf(line, iso)) throw new AppError("That isn't one of this bill's due dates.");
  const mark = { budgetLineId: id, dueDate: isoToDateColumn(iso) };
  if (paid) await prisma.billMark.createMany({ data: mark, skipDuplicates: true });
  else await prisma.billMark.deleteMany({ where: mark });
}
