import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { prisma, resetDb, createTestUser } from "../helpers/db";
import { budgetVsActual, categorySpend, monthlyIncomeExpense, periodTotals } from "@/lib/analytics";
import {
  getCategoryBudgetForPeriod,
  plannedExpensesForPeriods,
  recordBudgetLineDeletion,
  recordBudgetLineRevision,
  setPeriodBudgetOverride,
} from "@/lib/budget-history";

describe("budgetVsActual (spec Table 3-1)", () => {
  beforeEach(resetDb);
  afterAll(() => prisma.$disconnect());

  it("pairs budgeted vs spent per category, persisting a snapshot", async () => {
    const user = await createTestUser();
    const account = await prisma.account.create({
      data: { userId: user.id, name: "NCB", type: "checking", currency: "JMD", openingBalance: 0n, currentBalance: 0n },
    });
    const housing = await prisma.category.create({
      data: { userId: user.id, name: "Housing", kind: "expense" },
    });
    const food = await prisma.category.create({
      data: { userId: user.id, name: "Food", kind: "expense" },
    });

    await prisma.budgetLine.create({
      data: {
        userId: user.id,
        name: "Rent",
        categoryId: housing.id,
        amount: 15_000_000n,
        frequency: "monthly",
        paymentMethod: "cash",
        fundingAccountId: account.id,
        normalizedMonthly: 15_000_000n,
      },
    });
    // Food spend inside the month, plus a transfer that must be excluded.
    await prisma.transaction.createMany({
      data: [
        {
          accountId: account.id,
          amount: -541_250n,
          occurredAt: new Date(2026, 6, 10),
          categoryId: food.id,
          status: "confirmed",
        },
        {
          accountId: account.id,
          amount: -4_500_000n,
          occurredAt: new Date(2026, 6, 12),
          categoryId: food.id,
          status: "confirmed",
          transferGroupId: "tg1",
        },
        {
          accountId: account.id,
          amount: -100_000n,
          occurredAt: new Date(2026, 7, 1), // next month — outside range
          categoryId: food.id,
          status: "confirmed",
        },
      ],
    });

    const rows = await budgetVsActual(user.id, "2026-07", new Date(2026, 6, 1), new Date(2026, 7, 1));
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));

    expect(byName.Housing.budgeted).toBe(15_000_000);
    expect(byName.Housing.spent).toBe(0);
    expect(byName.Food.budgeted).toBe(0);
    expect(byName.Food.spent).toBe(541_250); // transfer + next-month excluded

    const persisted = await prisma.budgetPeriodActual.findMany({ where: { periodLabel: "2026-07" } });
    expect(persisted).toHaveLength(2);
  });

  it("ignores paused budget lines", async () => {
    const user = await createTestUser();
    const account = await prisma.account.create({
      data: { userId: user.id, name: "NCB", type: "checking", currency: "JMD", openingBalance: 0n, currentBalance: 0n },
    });
    const cat = await prisma.category.create({
      data: { userId: user.id, name: "Housing", kind: "expense" },
    });
    await prisma.budgetLine.create({
      data: {
        userId: user.id,
        name: "Rent",
        categoryId: cat.id,
        amount: 15_000_000n,
        frequency: "monthly",
        paymentMethod: "cash",
        fundingAccountId: account.id,
        normalizedMonthly: 15_000_000n,
        active: false,
      },
    });
    const rows = await budgetVsActual(user.id, "2026-07", new Date(2026, 6, 1), new Date(2026, 7, 1));
    expect(rows).toHaveLength(0);
  });

  it("freezes past periods when new lines are added or existing lines are edited/deleted", async () => {
    const user = await createTestUser();
    const account = await prisma.account.create({
      data: { userId: user.id, name: "NCB", type: "checking", currency: "JMD", openingBalance: 0n, currentBalance: 0n },
    });
    const utilities = await prisma.category.create({
      data: { userId: user.id, name: "Utilities", kind: "expense" },
    });
    const misc = await prisma.category.create({
      data: { userId: user.id, name: "Miscellaneous", kind: "expense" },
    });
    const gym = await prisma.category.create({
      data: { userId: user.id, name: "Gym", kind: "expense" },
    });

    // In 2026-09: Utilities = 8,000 and Gym = 5,000.
    const utilLine = await prisma.budgetLine.create({
      data: {
        userId: user.id,
        name: "JPS",
        categoryId: utilities.id,
        amount: 800_000n,
        frequency: "monthly",
        paymentMethod: "cash",
        fundingAccountId: account.id,
        normalizedMonthly: 800_000n,
      },
    });
    await recordBudgetLineRevision(prisma, utilLine, "2026-09");

    const gymLine = await prisma.budgetLine.create({
      data: {
        userId: user.id,
        name: "Gym membership",
        categoryId: gym.id,
        amount: 500_000n,
        frequency: "monthly",
        paymentMethod: "cash",
        fundingAccountId: account.id,
        normalizedMonthly: 500_000n,
      },
    });
    await recordBudgetLineRevision(prisma, gymLine, "2026-09");

    // In 2026-11: Utilities changes 8,000 → 10,000, Misc = 100,000 is added, Gym is deleted.
    const updatedUtil = await prisma.budgetLine.update({
      where: { id: utilLine.id },
      data: { amount: 1_000_000n, normalizedMonthly: 1_000_000n },
    });
    await recordBudgetLineRevision(prisma, updatedUtil, "2026-11");

    const miscLine = await prisma.budgetLine.create({
      data: {
        userId: user.id,
        name: "Miscellaneous",
        categoryId: misc.id,
        amount: 10_000_000n,
        frequency: "monthly",
        paymentMethod: "cash",
        fundingAccountId: account.id,
        normalizedMonthly: 10_000_000n,
      },
    });
    await recordBudgetLineRevision(prisma, miscLine, "2026-11");

    await recordBudgetLineDeletion(prisma, gymLine, "2026-11");
    await prisma.budgetLine.delete({ where: { id: gymLine.id } });

    // Record a late transaction in 2026-10 after the 2026-11 edits.
    await prisma.transaction.create({
      data: {
        accountId: account.id,
        amount: -750_000n,
        occurredAt: new Date(2026, 9, 15),
        categoryId: utilities.id,
        status: "confirmed",
      },
    });

    // 2026-10 must still see Utilities = 8,000, Gym = 5,000, NO Misc, and live spent = 7,500.
    const oct = await budgetVsActual(user.id, "2026-10", new Date(2026, 9, 1), new Date(2026, 10, 1));
    const octByName = Object.fromEntries(oct.map((r) => [r.name, r]));
    expect(octByName.Utilities).toMatchObject({ budgeted: 800_000, spent: 750_000 });
    expect(octByName.Gym).toMatchObject({ budgeted: 500_000, spent: 0 });
    expect(octByName.Miscellaneous).toBeUndefined();

    // Category drill-down helper agrees with 2026-10's snapshot.
    const octUtil = await getCategoryBudgetForPeriod(user.id, "2026-10", utilities.id);
    expect(octUtil.budgeted).toBe(800_000);
    expect(octUtil.lines.map((l) => l.name)).toEqual(["JPS"]);

    // 2026-11 sees Utilities = 10,000, Misc = 100,000, and NO Gym.
    const nov = await budgetVsActual(user.id, "2026-11", new Date(2026, 10, 1), new Date(2026, 11, 1));
    const novByName = Object.fromEntries(nov.map((r) => [r.name, r]));
    expect(novByName.Utilities).toMatchObject({ budgeted: 1_000_000, spent: 0 });
    expect(novByName.Miscellaneous).toMatchObject({ budgeted: 10_000_000, spent: 0 });
    expect(novByName.Gym).toBeUndefined();

    // Dashboard multi-period helper sums each month's historical budget.
    const octNovTotal = await plannedExpensesForPeriods(user.id, ["2026-10", "2026-11"], "JMD", "JMD");
    expect(octNovTotal).toBe(800_000 + 500_000 + 1_000_000 + 10_000_000);
  });

  it("supports manual overrides on past periods and rejects current periods", async () => {
    const user = await createTestUser();
    const account = await prisma.account.create({
      data: { userId: user.id, name: "NCB", type: "checking", currency: "JMD", openingBalance: 0n, currentBalance: 0n },
    });
    const utilities = await prisma.category.create({
      data: { userId: user.id, name: "Utilities", kind: "expense" },
    });
    const line = await prisma.budgetLine.create({
      data: {
        userId: user.id,
        name: "JPS",
        categoryId: utilities.id,
        amount: 1_000_000n,
        frequency: "monthly",
        paymentMethod: "cash",
        fundingAccountId: account.id,
        normalizedMonthly: 1_000_000n,
      },
    });
    await recordBudgetLineRevision(prisma, line, "2026-09");

    // Current period ("2026-11" as of 2026-11-28) cannot be overridden.
    const rejected = await setPeriodBudgetOverride(
      user.id,
      "2026-11",
      utilities.id,
      800_000,
      new Date(2026, 10, 28)
    );
    expect(rejected.ok).toBe(false);

    // Past period ("2026-10") can be adjusted and then reset.
    const adjusted = await setPeriodBudgetOverride(
      user.id,
      "2026-10",
      utilities.id,
      800_000,
      new Date(2026, 10, 28)
    );
    expect(adjusted.ok).toBe(true);

    const octAdjusted = await budgetVsActual(user.id, "2026-10", new Date(2026, 9, 1), new Date(2026, 10, 1));
    expect(octAdjusted[0]).toMatchObject({ budgeted: 800_000, overridden: true });

    // Setting override to 0 hides a zero-spend category and persists the 0 override.
    await setPeriodBudgetOverride(user.id, "2026-10", utilities.id, 0, new Date(2026, 10, 28));
    const octHidden = await budgetVsActual(user.id, "2026-10", new Date(2026, 9, 1), new Date(2026, 10, 1));
    expect(octHidden).toHaveLength(0);

    // Resetting override restores the saved revision (1,000,000).
    await setPeriodBudgetOverride(user.id, "2026-10", utilities.id, null, new Date(2026, 10, 28));
    const octReset = await budgetVsActual(user.id, "2026-10", new Date(2026, 9, 1), new Date(2026, 10, 1));
    expect(octReset[0]).toMatchObject({ budgeted: 1_000_000, overridden: false });
  });
});

describe("money back in a spending category", () => {
  beforeEach(resetDb);
  afterAll(() => prisma.$disconnect());

  it("lowers spending instead of counting as income, everywhere", async () => {
    const user = await createTestUser();
    const account = await prisma.account.create({
      data: { userId: user.id, name: "Cash", type: "cash", currency: "JMD", openingBalance: 0n, currentBalance: 0n },
    });
    const category = (name: string, kind: "expense" | "income" | "both") =>
      prisma.category.create({ data: { userId: user.id, name, kind } });
    const food = await category("Food", "expense");
    const travel = await category("Travel", "expense");
    const income = await category("Other Income", "income");
    const either = await category("Either", "both");
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const row = (categoryId: string | null, amount: bigint, extra = {}) => ({
      accountId: account.id, categoryId, amount, occurredAt: start, status: "confirmed" as const, ...extra,
    });
    await prisma.transaction.createMany({
      data: [
        row(food.id, -1_000_000n),
        row(food.id, 400_000n),
        row(food.id, 50_000n, { status: "pending_review" }),
        row(food.id, 70_000n, { transferGroupId: "tg" }),
        row(travel.id, -10_000n),
        row(travel.id, 30_000n), // more back than spent
        row(income.id, 200_000n),
        row(either.id, 5_000n),
        row(null, 1_000n),
      ],
    });

    const rows = await budgetVsActual(user.id, "2026-07", start, end);
    expect(Object.fromEntries(rows.map((r) => [r.name, r.spent]))).toEqual({ Food: 600_000, Travel: 0 });

    const spend = (await categorySpend(user.id, start, end)).get("JMD")!;
    expect(spend.map((c) => [c.name, c.spent])).toEqual([["Food", 600_000]]);

    const expected = { income: 206_000, expense: 580_000 };
    expect((await periodTotals(user.id, start, end)).get("JMD")).toEqual(expected);
    expect((await monthlyIncomeExpense(user.id, 1)).get("JMD")![0]).toMatchObject(expected);
  });
});

describe("monthlyIncomeExpense", () => {
  beforeEach(resetDb);
  afterAll(() => prisma.$disconnect());

  it("buckets by month per currency, excluding transfers and pending", async () => {
    const user = await createTestUser();
    const account = await prisma.account.create({
      data: { userId: user.id, name: "NCB", type: "checking", currency: "JMD", openingBalance: 0n, currentBalance: 0n },
    });
    const now = new Date();
    const thisMonth = new Date(now.getFullYear(), now.getMonth(), 5);
    await prisma.transaction.createMany({
      data: [
        { accountId: account.id, amount: 35_000_000n, occurredAt: thisMonth, status: "confirmed" },
        { accountId: account.id, amount: -541_250n, occurredAt: thisMonth, status: "confirmed" },
        { accountId: account.id, amount: -4_500_000n, occurredAt: thisMonth, status: "confirmed", transferGroupId: "tg" },
        { accountId: account.id, amount: -999_999n, occurredAt: thisMonth, status: "pending_review" },
      ],
    });
    const result = await monthlyIncomeExpense(user.id, 6);
    const jmd = result.get("JMD")!;
    expect(jmd).toHaveLength(6); // continuous axis
    const current = jmd[jmd.length - 1];
    expect(current.income).toBe(35_000_000);
    expect(current.expense).toBe(541_250);
  });
});
