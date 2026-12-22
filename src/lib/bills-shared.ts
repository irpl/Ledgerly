// Client-safe bill-reminder logic. A budget line with a due date is a bill: its
// due dates repeat on the line's frequency from the first one, and each is paid
// either by a confirmed payment whose vendor/description contains the line's
// match text, or by the user ticking it off ("Mark paid").
//
// Everything here works on calendar days (whole days since 1970-01-01), so no
// time zone can shift a due date. Callers turn a payment's instant into its
// local calendar day before passing it in.
import type { FrequencyValue } from "@/lib/budget-shared";

/** Due dates outside this range are typos (a two-digit year gives 0026). */
export const MIN_DUE_DATE = "2000-01-01";
export const MAX_DUE_DATE = "2099-12-31";

/** At most this many unpaid dates are listed per bill; older ones are summarised by count. */
export const MAX_DUE_LISTED = 24;

/** Days before a due date that a bill starts showing as due. */
export const BILL_LEAD_DAYS = 3;

const MS_PER_DAY = 86_400_000;

/** "YYYY-MM-DD" → day number. */
export function dayFromISO(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}

/** A `@db.Date` column comes back as UTC midnight of that calendar date. */
export function dateColumnToISO(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" → the value to store in a `@db.Date` column. */
export function isoToDateColumn(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

/** Day number → "YYYY-MM-DD". */
export function isoFromDay(day: number): string {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

const MONTH_STEP: Partial<Record<FrequencyValue, number>> = {
  monthly: 1,
  bimonthly: 2,
  quarterly: 3,
  semiannual: 6,
  annual: 12,
};

const DAY_STEP: Partial<Record<FrequencyValue, number>> = { weekly: 7, biweekly: 14 };

/** Longest gap between two due dates, in days. */
export function maxPeriodDays(frequency: FrequencyValue): number {
  const days = DAY_STEP[frequency];
  if (days) return days;
  return Math.ceil(MONTH_STEP[frequency]! * 30.5) + 1;
}

/**
 * The k-th due date counted from the first (k may be negative). Monthly-type
 * steps keep the first date's day of the month, clamped to short months (a bill
 * due on the 31st is due on 28/29 Feb), and never drift.
 */
export function occurrence(firstDay: number, frequency: FrequencyValue, k: number): number {
  const days = DAY_STEP[frequency];
  if (days) return firstDay + k * days;
  const first = new Date(firstDay * MS_PER_DAY);
  const monthIndex = first.getUTCFullYear() * 12 + first.getUTCMonth() + k * MONTH_STEP[frequency]!;
  const year = Math.floor(monthIndex / 12);
  const month = monthIndex - year * 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Math.round(Date.UTC(year, month, Math.min(first.getUTCDate(), lastDay)) / MS_PER_DAY);
}

/** The first due date on or after `day`. */
export function nextScheduled(firstDay: number, frequency: FrequencyValue, day: number): number {
  let k = 0;
  while (occurrence(firstDay, frequency, k) < day) k++;
  return occurrence(firstDay, frequency, k);
}

export type BillPayment = { id: string; day: number };

export type BillOccurrence = {
  day: number;
  /** How it was paid: the matching transaction's id, "mark" for a manual tick, or null. */
  paidBy: string | "mark" | null;
};

export type BillSchedule = {
  /** Every due date from the first up to a little past today, oldest first. */
  occurrences: BillOccurrence[];
  /** Earliest unpaid due date, overdue or not. */
  nextUnpaid: number;
  /** Unpaid due dates on or before today + lead days: what needs attention. */
  due: { day: number; overdue: boolean }[];
};

/**
 * Work out which due dates are paid.
 *
 * Payments are taken oldest first, and each pays the earliest due date still
 * open, so a late payment settles the overdue bill rather than the next one.
 * A payment can't reach more than one period ahead of its own date. Payments
 * from before the schedule starts are ignored, except within a short grace
 * window before the first due date's period opens (so a bill paid a few days
 * late for the cycle before the first due date doesn't count toward it).
 */
export function billSchedule(input: {
  firstDay: number;
  frequency: FrequencyValue;
  /** Matching confirmed payments, any order. */
  payments: BillPayment[];
  /** Due dates ticked off by hand. */
  marks: number[];
  today: number;
  leadDays?: number;
}): BillSchedule {
  const { firstDay, frequency, today } = input;
  const leadDays = input.leadDays ?? BILL_LEAD_DAYS;
  const period = maxPeriodDays(frequency);
  const grace = Math.min(7, Math.floor(period / 4));
  const opensAfter = occurrence(firstDay, frequency, -1) + grace;

  const payments = input.payments
    .filter((p) => p.day > opensAfter)
    .sort((a, b) => a.day - b.day || a.id.localeCompare(b.id));
  const lastPayment = payments.length > 0 ? payments[payments.length - 1].day : today;
  const horizon = Math.max(today + leadDays, lastPayment + period);

  const occurrences: BillOccurrence[] = [];
  for (let k = 0; k < 5000; k++) {
    const day = occurrence(firstDay, frequency, k);
    if (day > horizon && occurrences.length > 0) break;
    occurrences.push({ day, paidBy: null });
  }

  const marks = new Set(input.marks);
  for (const o of occurrences) if (marks.has(o.day)) o.paidBy = "mark";

  for (const p of payments) {
    const open = occurrences.find((o) => o.paidBy === null && o.day <= p.day + period);
    if (open) open.paidBy = p.id;
  }

  // The schedule always ends with at least one unpaid date: extend past the horizon if prepaid.
  let k = occurrences.length;
  while (!occurrences.some((o) => o.paidBy === null)) {
    const day = occurrence(firstDay, frequency, k++);
    occurrences.push({ day, paidBy: marks.has(day) ? "mark" : null });
  }

  const unpaid = occurrences.filter((o) => o.paidBy === null);
  return {
    occurrences,
    nextUnpaid: unpaid[0].day,
    due: unpaid
      .filter((o) => o.day <= today + leadDays)
      .map((o) => ({ day: o.day, overdue: o.day < today })),
  };
}

/** True when the payment's vendor name or description contains the match text (case-insensitive). */
export function matchesBill(
  match: string,
  payment: { vendorName?: string | null; description?: string | null }
): boolean {
  const needle = match.trim().toLowerCase();
  if (!needle) return false;
  return [payment.vendorName, payment.description].some(
    (s) => !!s && s.toLowerCase().includes(needle)
  );
}

export type BillDTO = {
  budgetLineId: string;
  name: string;
  amount: number; // minor units
  currency: string;
  frequency: FrequencyValue;
  billMatch: string | null;
  /** "YYYY-MM-DD" */
  nextUnpaid: string;
  /** Unpaid dates needing attention, oldest first (capped at MAX_DUE_LISTED, newest kept). */
  due: { date: string; overdue: boolean }[];
  /** How many unpaid dates need attention in all, including any not listed. */
  dueCount: number;
  /** The latest due date that is paid, and how. */
  lastPaid: PaidDate | null;
  /** The first due date; later ones follow `frequency`. */
  firstDue: string;
  /** Every paid due date, oldest first. */
  paid: PaidDate[];
};

export type PaidDate = {
  /** The due date that was paid. */
  date: string;
  /** Ticked off by hand rather than matched to a payment. */
  byMark: boolean;
  /** The day the matching payment was made, or null for a manual tick. */
  paidOn: string | null;
};

export type BillOnDay = {
  bill: BillDTO;
  /** The due date. */
  date: string;
  status: "overdue" | "due" | "upcoming" | "paid";
  /** Set when status is "paid". */
  paid: PaidDate | null;
};

/** Every due date falling in a month ("YYYY-MM"), in date order: the bills calendar. */
export function billsInMonth(bills: BillDTO[], month: string, todayISO: string): BillOnDay[] {
  const today = dayFromISO(todayISO);
  const start = dayFromISO(`${month}-01`);
  const end = occurrence(start, "monthly", 1);
  const found: BillOnDay[] = [];
  for (const bill of bills) {
    const first = dayFromISO(bill.firstDue);
    const paidByDate = new Map(bill.paid.map((p) => [p.date, p]));
    for (let k = 0; ; k++) {
      const day = occurrence(first, bill.frequency, k);
      if (day >= end) break;
      if (day < start) continue;
      const date = isoFromDay(day);
      const paid = paidByDate.get(date) ?? null;
      const status = paid
        ? "paid"
        : day < today
          ? "overdue"
          : day <= today + BILL_LEAD_DAYS
            ? "due"
            : "upcoming";
      found.push({ bill, date, status, paid });
    }
  }
  return found.sort((a, b) => a.date.localeCompare(b.date));
}

/** "2026-11-25" → "Wed 25 Nov" (or "25 Nov 2027" when not this year). */
export function formatDueDate(iso: string, todayISO: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const thisYear = todayISO.slice(0, 4) === iso.slice(0, 4);
  return d.toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(thisYear ? { weekday: "short" } : { year: "numeric" }),
  });
}
