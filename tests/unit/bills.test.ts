import { describe, it, expect } from "vitest";
import {
  billSchedule,
  billsInMonth,
  dayFromISO as d,
  isoFromDay,
  matchesBill,
  nextScheduled,
  occurrence,
  type BillDTO,
} from "@/lib/bills-shared";

const iso = (days: number[]) => days.map(isoFromDay);

describe("occurrence", () => {
  it("keeps the day of the month and clamps to short months", () => {
    const first = d("2026-01-31");
    expect(iso([0, 1, 2, 3].map((k) => occurrence(first, "monthly", k)))).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
    ]);
  });

  it("steps backwards and across years", () => {
    expect(isoFromDay(occurrence(d("2026-01-25"), "monthly", -1))).toBe("2025-12-25");
    expect(isoFromDay(occurrence(d("2026-11-25"), "quarterly", 1))).toBe("2027-02-25");
    expect(isoFromDay(occurrence(d("2026-11-25"), "annual", 1))).toBe("2027-11-25");
  });

  it("uses whole weeks for weekly and fortnightly bills", () => {
    expect(isoFromDay(occurrence(d("2026-11-02"), "biweekly", 2))).toBe("2026-11-30");
  });

  it("finds the next scheduled date on or after a day", () => {
    expect(isoFromDay(nextScheduled(d("2026-09-25"), "monthly", d("2026-11-15")))).toBe("2026-11-25");
    expect(isoFromDay(nextScheduled(d("2026-09-25"), "monthly", d("2026-11-25")))).toBe("2026-11-25");
  });
});

describe("billSchedule", () => {
  const first = d("2026-11-25");
  const base = { firstDay: first, frequency: "monthly" as const, marks: [] as number[] };

  it("is not due until the lead window, then due, then overdue", () => {
    expect(billSchedule({ ...base, payments: [], today: d("2026-11-15") }).due).toEqual([]);
    expect(billSchedule({ ...base, payments: [], today: d("2026-11-22") }).due).toEqual([
      { day: first, overdue: false },
    ]);
    expect(billSchedule({ ...base, payments: [], today: d("2026-11-26") }).due).toEqual([
      { day: first, overdue: true },
    ]);
  });

  it("an early payment ticks off the coming due date", () => {
    const s = billSchedule({
      ...base,
      payments: [{ id: "jps-nov", day: d("2026-11-20") }],
      today: d("2026-11-23"),
    });
    expect(s.due).toEqual([]);
    expect(isoFromDay(s.nextUnpaid)).toBe("2026-12-25");
    expect(s.occurrences[0].paidBy).toBe("jps-nov");
  });

  it("a late payment settles the overdue bill, not the next one", () => {
    const s = billSchedule({
      ...base,
      payments: [{ id: "late", day: d("2026-12-05") }],
      today: d("2026-12-06"),
    });
    expect(s.occurrences[0].paidBy).toBe("late");
    expect(isoFromDay(s.nextUnpaid)).toBe("2026-12-25");
    expect(s.due).toEqual([]);
  });

  it("ignores last cycle's payment made just before the first due date was set", () => {
    // October's bill (due 25 Oct) paid on 28 Oct must not count for November.
    const s = billSchedule({
      ...base,
      payments: [{ id: "oct", day: d("2026-10-28") }],
      today: d("2026-11-23"),
    });
    expect(s.occurrences[0].paidBy).toBeNull();
    expect(s.due).toEqual([{ day: first, overdue: false }]);
  });

  it("counts payments in order, whatever order they arrive in", () => {
    const s = billSchedule({
      ...base,
      payments: [
        { id: "dec", day: d("2026-12-20") },
        { id: "nov", day: d("2026-11-21") },
      ],
      today: d("2026-12-23"),
    });
    expect(s.occurrences.slice(0, 2).map((o) => o.paidBy)).toEqual(["nov", "dec"]);
  });

  it("a payment can't pay more than one period ahead", () => {
    // A duplicate charge the next day can't reach 25 Dec, so it pays nothing.
    const dup = billSchedule({
      ...base,
      payments: [
        { id: "nov", day: d("2026-11-20") },
        { id: "double", day: d("2026-11-21") },
      ],
      today: d("2026-11-23"),
    });
    expect(dup.occurrences.map((o) => o.paidBy)).not.toContain("double");
    expect(isoFromDay(dup.nextUnpaid)).toBe("2026-12-25");

    // Paying December's bill in early December, after November's, prepays it.
    const pre = billSchedule({
      ...base,
      payments: [
        { id: "nov", day: d("2026-11-20") },
        { id: "dec", day: d("2026-12-01") },
      ],
      today: d("2026-12-02"),
    });
    expect(pre.occurrences[1].paidBy).toBe("dec");
    expect(isoFromDay(pre.nextUnpaid)).toBe("2027-01-25");
  });

  it("a manual tick pays that date and leaves payments for the next", () => {
    const s = billSchedule({
      ...base,
      payments: [{ id: "dec", day: d("2026-12-20") }],
      marks: [first],
      today: d("2026-12-23"),
    });
    expect(s.occurrences.slice(0, 2).map((o) => o.paidBy)).toEqual(["mark", "dec"]);
    expect(s.due).toEqual([]);
  });

  it("lists every missed due date when several are unpaid", () => {
    const s = billSchedule({ ...base, payments: [], today: d("2027-01-26") });
    expect(s.due.map((x) => isoFromDay(x.day))).toEqual(["2026-11-25", "2026-12-25", "2027-01-25"]);
    expect(s.due.every((x) => x.overdue)).toBe(true);
  });
});

describe("billsInMonth", () => {
  const bill = (over: Partial<BillDTO>): BillDTO => ({
    budgetLineId: "b",
    name: "Bill",
    amount: 100,
    currency: "JMD",
    frequency: "monthly",
    billMatch: null,
    nextUnpaid: "",
    due: [],
    dueCount: 0,
    lastPaid: null,
    firstDue: "2026-11-25",
    paid: [],
    ...over,
  });
  const show = (bills: BillDTO[], month: string, today: string) =>
    billsInMonth(bills, month, today).map((b) => `${b.date} ${b.status}`);

  it("gives each due date in the month its status", () => {
    const paid = [{ date: "2026-12-02", byMark: true, paidOn: null }];
    const weekly = bill({ frequency: "weekly", firstDue: "2026-12-02", paid });
    expect(show([weekly], "2026-12", "2026-12-15")).toEqual([
      "2026-12-02 paid",
      "2026-12-09 overdue",
      "2026-12-16 due",
      "2026-12-23 upcoming",
      "2026-12-30 upcoming",
    ]);
  });

  it("shows nothing before the first due date, and clamps to short months", () => {
    const b = bill({ firstDue: "2026-12-31" });
    expect(show([b], "2026-11", "2026-12-15")).toEqual([]);
    expect(show([b], "2027-02", "2026-12-15")).toEqual(["2027-02-28 upcoming"]);
  });

  it("sorts several bills by date", () => {
    const bills = [bill({ firstDue: "2026-11-28" }), bill({ firstDue: "2026-11-03" })];
    expect(show(bills, "2026-12", "2026-12-01")).toEqual([
      "2026-12-03 due",
      "2026-12-28 upcoming",
    ]);
  });
});

describe("matchesBill", () => {
  it("matches the vendor or description, ignoring case", () => {
    expect(matchesBill("JPS", { vendorName: "jps co ltd" })).toBe(true);
    expect(matchesBill("jps", { description: "POS JPS BILL PAY" })).toBe(true);
    expect(matchesBill("JPS", { vendorName: "NWC", description: "Water" })).toBe(false);
    expect(matchesBill("  ", { vendorName: "anything" })).toBe(false);
  });
});
