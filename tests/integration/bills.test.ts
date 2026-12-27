import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { updateBudgetLine } from "@/lib/budget";
import { prisma, resetDb, createTestUser } from "../helpers/db";
import { getBills, billsDueCount, isDueDateOf, billFieldChanges } from "@/lib/bills";
import { isoToDateColumn } from "@/lib/bills-shared";

describe("bill reminders", () => {
  beforeEach(resetDb);
  afterAll(() => prisma.$disconnect());

  async function setup(opts: { billMatch?: string | null } = {}) {
    const user = await createTestUser();
    const checking = await prisma.account.create({
      data: { userId: user.id, name: "NCB", type: "checking", currency: "JMD" },
    });
    const utilities = await prisma.category.create({
      data: { userId: user.id, name: "Utilities", kind: "expense" },
    });
    const jps = await prisma.vendor.create({
      data: { userId: user.id, name: "JPS Co Ltd", nameNormalized: "jps co ltd" },
    });
    const line = await prisma.budgetLine.create({
      data: {
        userId: user.id,
        name: "Electricity",
        categoryId: utilities.id,
        amount: 1_200_000n,
        frequency: "monthly",
        paymentMethod: "cash",
        fundingAccountId: checking.id,
        normalizedMonthly: 1_200_000n,
        dueDate: isoToDateColumn("2026-11-25"),
        billMatch: opts.billMatch === undefined ? "JPS" : opts.billMatch,
      },
    });
    // A second bill in the same category, paid to someone else.
    await prisma.budgetLine.create({
      data: {
        userId: user.id,
        name: "Water",
        categoryId: utilities.id,
        amount: 400_000n,
        frequency: "monthly",
        paymentMethod: "cash",
        fundingAccountId: checking.id,
        normalizedMonthly: 400_000n,
        dueDate: isoToDateColumn("2026-12-10"),
        billMatch: "NWC",
      },
    });
    return { user, checking, utilities, jps, line };
  }

  function pay(
    accountId: string,
    occurredAt: string,
    extra: { vendorId?: string; description?: string; status?: "confirmed" | "pending_review"; amount?: bigint; transferGroupId?: string } = {}
  ) {
    return prisma.transaction.create({
      data: {
        accountId,
        amount: extra.amount ?? -1_150_000n,
        // Midday local time, so the calendar day is unambiguous.
        occurredAt: new Date(`${occurredAt}T12:00:00`),
        vendorId: extra.vendorId,
        description: extra.description,
        status: extra.status ?? "confirmed",
        transferGroupId: extra.transferGroupId,
      },
    });
  }

  const electricity = async (userId: string, today: string) =>
    (await getBills(userId, today)).find((b) => b.name === "Electricity")!;

  it("reminds before the due date and clears once the JPS payment is confirmed", async () => {
    const { user, checking, jps } = await setup();
    expect((await electricity(user.id, "2026-11-15")).due).toEqual([]);
    expect((await electricity(user.id, "2026-11-22")).due).toEqual([
      { date: "2026-11-25", overdue: false },
    ]);

    const tx = await pay(checking.id, "2026-11-23", { vendorId: jps.id, status: "pending_review" });
    // Still waiting in the review queue: doesn't count yet.
    expect((await electricity(user.id, "2026-11-23")).due).toHaveLength(1);

    await prisma.transaction.update({ where: { id: tx.id }, data: { status: "confirmed" } });
    const bill = await electricity(user.id, "2026-11-23");
    expect(bill.due).toEqual([]);
    expect(bill.nextUnpaid).toBe("2026-12-25");
    expect(bill.lastPaid).toEqual({ date: "2026-11-25", byMark: false, paidOn: "2026-11-23" });
    expect(bill.firstDue).toBe("2026-11-25");
    expect(bill.paid).toEqual([bill.lastPaid]);
  });

  it("matches on the description when the transaction has no vendor", async () => {
    const { user, checking } = await setup();
    await pay(checking.id, "2026-11-20", { description: "POS PURCHASE JPS BILL PAYMENT" });
    expect((await electricity(user.id, "2026-11-23")).due).toEqual([]);
  });

  it("matches text with a backslash in it", async () => {
    const { user, checking } = await setup({ billMatch: "JPS\\BILL" });
    await pay(checking.id, "2026-11-20", { description: "jps\\bill 123" });
    expect((await electricity(user.id, "2026-11-23")).due).toEqual([]);
  });

  it("ignores income, transfers, other payees and other users' payments", async () => {
    const { user, checking, jps } = await setup();
    await pay(checking.id, "2026-11-20", { vendorId: jps.id, amount: 1_150_000n }); // a refund
    await pay(checking.id, "2026-11-20", { description: "JPS", transferGroupId: "t-1" });
    await pay(checking.id, "2026-11-20", { description: "NWC water" });
    const other = await setup();
    await pay(other.checking.id, "2026-11-20", { vendorId: other.jps.id });

    expect((await electricity(user.id, "2026-11-26")).due).toEqual([
      { date: "2026-11-25", overdue: true },
    ]);
  });

  it("goes overdue, and Mark paid clears it", async () => {
    const { user, line } = await setup({ billMatch: null });
    expect((await electricity(user.id, "2026-11-27")).due).toEqual([
      { date: "2026-11-25", overdue: true },
    ]);
    await prisma.billMark.create({
      data: { budgetLineId: line.id, dueDate: isoToDateColumn("2026-11-25") },
    });
    const bill = await electricity(user.id, "2026-11-27");
    expect(bill.due).toEqual([]);
    expect(bill.lastPaid?.byMark).toBe(true);
  });

  it("deleting the payment brings the reminder back", async () => {
    const { user, checking, jps } = await setup();
    const tx = await pay(checking.id, "2026-11-20", { vendorId: jps.id });
    expect((await electricity(user.id, "2026-11-23")).due).toEqual([]);
    await prisma.transaction.delete({ where: { id: tx.id } });
    expect((await electricity(user.id, "2026-11-23")).due).toHaveLength(1);
  });

  it("skips paused lines and lines without a due date", async () => {
    const { user, line } = await setup();
    await prisma.budgetLine.update({ where: { id: line.id }, data: { active: false } });
    const names = (await getBills(user.id, "2026-11-23")).map((b) => b.name);
    expect(names).toEqual(["Water"]);
  });

  it("counts everything needing attention for the nav badge", async () => {
    const { user } = await setup();
    expect(await billsDueCount(user.id, "2026-11-01")).toBe(0);
    expect(await billsDueCount(user.id, "2026-11-23")).toBe(1);
    // Electricity is one bill, however many of its dates are unpaid.
    expect(await billsDueCount(user.id, "2026-12-28")).toBe(2);
  });

  it("only accepts real due dates of the line for Mark paid", async () => {
    const { line } = await setup();
    expect(isDueDateOf(line, "2026-11-25")).toBe(true);
    expect(isDueDateOf(line, "2027-01-25")).toBe(true);
    expect(isDueDateOf(line, "2026-11-26")).toBe(false);
    expect(isDueDateOf(line, "2026-10-25")).toBe(false);
  });
  it("gives a payment to the bill with the longest matching name only", async () => {
    const { user, checking, utilities } = await setup();
    const solar = await prisma.budgetLine.create({
      data: {
        userId: user.id,
        name: "Solar lease",
        categoryId: utilities.id,
        amount: 500_000n,
        frequency: "monthly",
        paymentMethod: "cash",
        fundingAccountId: checking.id,
        normalizedMonthly: 500_000n,
        dueDate: isoToDateColumn("2026-11-25"),
        billMatch: "JPS Solar",
      },
    });
    await pay(checking.id, "2026-11-20", { description: "JPS SOLAR LEASE" });
    const bills = await getBills(user.id, "2026-11-23");
    expect(bills.find((b) => b.budgetLineId === solar.id)!.due).toEqual([]);
    expect(bills.find((b) => b.name === "Electricity")!.due).toHaveLength(1);
  });

  it("drops manual ticks when the schedule changes, and clears the match with the date", async () => {
    const { line } = await setup();
    await prisma.billMark.create({
      data: { budgetLineId: line.id, dueDate: isoToDateColumn("2026-11-25") },
    });
    // Same date and frequency: ticks kept.
    await billFieldChanges(prisma, line, { dueDate: isoToDateColumn("2026-11-25"), frequency: "monthly" });
    expect(await prisma.billMark.count({ where: { budgetLineId: line.id } })).toBe(1);
    // New due date: ticks gone.
    await billFieldChanges(prisma, line, { dueDate: isoToDateColumn("2026-11-28") });
    expect(await prisma.billMark.count({ where: { budgetLineId: line.id } })).toBe(0);
    expect(await billFieldChanges(prisma, line, { dueDate: null })).toEqual({ dueDate: null, billMatch: null });
  });

  it("keeps the ticks when saving the new schedule fails", async () => {
    const { user, line } = await setup();
    const mark = { budgetLineId: line.id, dueDate: isoToDateColumn("2026-11-25") };
    await prisma.billMark.create({ data: mark });
    const tooBig = { dueDate: isoToDateColumn("2026-11-28"), amount: 2n ** 64n };
    await expect(updateBudgetLine(user.id, line.id, tooBig)).rejects.toThrow();
    expect(await prisma.billMark.count({ where: mark })).toBe(1);
  });

  it("caps the listed dates but still counts them all", async () => {
    const { user, line } = await setup();
    await prisma.budgetLine.update({
      where: { id: line.id },
      data: { dueDate: isoToDateColumn("2020-01-25"), frequency: "weekly" },
    });
    const bill = await electricity(user.id, "2026-11-23");
    expect(bill.due).toHaveLength(24);
    expect(bill.dueCount).toBeGreaterThan(300);
    // The row on the dashboard is about the oldest, listed or not.
    expect(bill.nextUnpaid).toBe("2020-01-25");
    expect(bill.due[bill.due.length - 1].date > "2026-11-01").toBe(true);
  });
});
