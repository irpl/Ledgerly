import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { prisma, resetDb, createTestUser } from "../helpers/db";
import {
  confirmTransaction,
  createTransaction,
  createTransfer,
  deleteTransaction,
  updateTransaction,
  updateTransfer,
} from "@/lib/ledger";
import {
  cleanSearchParams,
  filtersFromParams,
  transactionTotals,
  transactionWhere,
} from "@/lib/transaction-search";
import { budgetVsActual, runningBalance } from "@/lib/analytics";
import { localDate } from "@/lib/dates";
import { createCategory, deleteCategory, updateCategory } from "@/lib/categories";
import { createBudgetLine, deleteBudgetLine, updateBudgetLine } from "@/lib/budget";
import { getCategoryBudgetForPeriod, setPeriodBudgetOverride } from "@/lib/budget-history";
import { updateProfile } from "@/lib/profile";
import { updateAccount } from "@/lib/accounts";
import { listVendors, possibleDuplicates } from "@/lib/transactions";

let userId: string;
beforeEach(async () => {
  await resetDb();
  userId = (await createTestUser()).id;
});
afterAll(() => prisma.$disconnect());

const account = (name: string, currency = "JMD", owner = userId) =>
  prisma.account.create({
    data: {
      userId: owner,
      name,
      type: "checking",
      currency,
      openingBalance: 100_000n,
      currentBalance: 100_000n,
    },
  });
const category = (name: string, owner = userId) =>
  prisma.category.create({ data: { userId: owner, name, kind: "expense" } });
const balance = async (id: string) =>
  (await prisma.account.findUniqueOrThrow({ where: { id } })).currentBalance;

/** `amount` is signed here for readability: negative is money out. */
const entry = (accountId: string, amount: bigint, extra = {}) => ({
  accountId,
  amount: amount < 0n ? -amount : amount,
  direction: amount < 0n ? ("out" as const) : ("in" as const),
  occurredAt: new Date(2026, 6, 15, 12),
  categoryId: null,
  vendorName: null,
  description: null,
  notes: null,
  ...extra,
});
const move = (fromAccountId: string, toAccountId: string, amount: bigint, extra = {}) => ({
  fromAccountId,
  toAccountId,
  amount,
  toAmount: null,
  occurredAt: new Date(2026, 6, 15, 12),
  description: null,
  notes: null,
  ...extra,
});

describe("ledger writes", () => {
  it("keeps the balance right when many writes land at once", async () => {
    const [a, b] = [await account("A"), await account("B")];
    await Promise.all([
      ...Array.from({ length: 10 }, () => createTransaction(userId, entry(a.id, -100n))),
      // Opposite directions at the same time would deadlock without a lock order.
      ...Array.from({ length: 5 }, () => createTransfer(userId, move(a.id, b.id, 10n))),
      ...Array.from({ length: 5 }, () => createTransfer(userId, move(b.id, a.id, 30n))),
    ]);
    expect(await balance(a.id)).toBe(100_000n - 1000n - 50n + 150n);
    expect(await balance(b.id)).toBe(100_000n + 50n - 150n);
  });

  it("refuses another user's account or category, and saves nothing", async () => {
    const stranger = (await createTestUser()).id;
    const mine = await account("Mine");
    const theirs = await account("Theirs", "JMD", stranger);
    const theirCategory = await category("Theirs", stranger);
    await expect(createTransaction(userId, entry(theirs.id, -1n))).rejects.toThrow("No account with id");
    await expect(
      createTransaction(userId, entry(mine.id, -1n, { categoryId: theirCategory.id }))
    ).rejects.toThrow("No category with id");
    await expect(createTransfer(userId, move(mine.id, theirs.id, 1n))).rejects.toThrow("No account with id");
    expect(await prisma.transaction.count()).toBe(0);
  });

  it("moves the amount when a transaction changes account", async () => {
    const [a, b] = [await account("A"), await account("B")];
    const t = await createTransaction(userId, entry(a.id, -500n));
    await updateTransaction(userId, t.id, { accountId: b.id });
    expect([await balance(a.id), await balance(b.id)]).toEqual([100_000n, 99_500n]);
  });

  it("keeps every cached balance right when one transaction is moved from two places", async () => {
    const accounts = [await account("A"), await account("B"), await account("C")];
    const [a, b, c] = accounts;
    const t = await createTransaction(userId, entry(a.id, -500n));
    const { transferGroupId } = await createTransfer(userId, move(a.id, b.id, 70n));
    await Promise.all([
      updateTransaction(userId, t.id, { accountId: b.id }),
      updateTransaction(userId, t.id, { accountId: c.id }),
      updateTransfer(userId, transferGroupId, move(b.id, c.id, 70n)),
      updateTransfer(userId, transferGroupId, move(c.id, a.id, 70n)),
    ]);
    for (const { id } of accounts) {
      const { _sum } = await prisma.transaction.aggregate({
        where: { accountId: id },
        _sum: { amount: true },
      });
      expect(await balance(id)).toBe(100_000n + (_sum.amount ?? 0n));
    }
  });

  it("changes only what it is given: size, sign, or neither", async () => {
    const t = await createTransaction(userId, entry((await account("A")).id, -500n));
    expect((await updateTransaction(userId, t.id, { notes: "x" })).amount).toBe(-500n);
    expect((await updateTransaction(userId, t.id, { amount: 200n })).amount).toBe(-200n);
    expect((await updateTransaction(userId, t.id, { direction: "in" })).amount).toBe(200n);
  });

  it("confirms once, and remembers the category for the vendor", async () => {
    const a = await account("A");
    const food = await category("Food");
    const vendor = await prisma.vendor.create({
      data: { userId, name: "Hi-Lo", nameNormalized: "hi-lo" },
    });
    const pending = await prisma.transaction.create({
      data: {
        accountId: a.id,
        amount: -500n,
        occurredAt: new Date(),
        status: "pending_review",
        vendorId: vendor.id,
      },
    });
    const results = await Promise.allSettled([
      confirmTransaction(userId, pending.id, food.id),
      confirmTransaction(userId, pending.id, food.id),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await balance(a.id)).toBe(99_500n);
    expect((await prisma.vendor.findFirstOrThrow()).defaultCategoryId).toBe(food.id);
  });
});

describe("transfers", () => {
  it("edits both sides together and rebalances every account involved", async () => {
    const [a, b, usd] = [await account("A"), await account("B"), await account("C", "USD")];
    const { transferGroupId } = await createTransfer(userId, move(a.id, b.id, 1_000n));
    await expect(
      updateTransfer(userId, transferGroupId, move(a.id, usd.id, 16_000n))
    ).rejects.toThrow("different currencies");
    await updateTransfer(userId, transferGroupId, move(a.id, usd.id, 16_000n, { toAmount: 100n }));
    expect(await balance(a.id)).toBe(84_000n);
    expect(await balance(b.id)).toBe(100_000n);
    expect(await balance(usd.id)).toBe(100_100n);
    expect(await prisma.transaction.count()).toBe(2);
  });

  it("can't create money between two accounts in one currency", async () => {
    const [a, b] = [await account("A"), await account("B")];
    await expect(
      createTransfer(userId, move(a.id, b.id, 100n, { toAmount: 500n }))
    ).rejects.toThrow("Both accounts are in JMD");
    await createTransfer(userId, move(a.id, b.id, 100n, { toAmount: 100n }));
    expect(await balance(b.id)).toBe(100_100n);
  });

  it("can only be edited as a pair, by its owner, and is deleted as a pair", async () => {
    const [a, b] = [await account("A"), await account("B")];
    const { transferGroupId, out } = await createTransfer(userId, move(a.id, b.id, 1_000n));
    await expect(updateTransaction(userId, out.id, { amount: 1n })).rejects.toThrow("transfer");
    const stranger = (await createTestUser()).id;
    await expect(
      updateTransfer(stranger, transferGroupId, move(a.id, b.id, 1n))
    ).rejects.toMatchObject({ status: 404 });
    await deleteTransaction(userId, out.id);
    expect(await prisma.transaction.count()).toBe(0);
    expect([await balance(a.id), await balance(b.id)]).toEqual([100_000n, 100_000n]);
  });
});

describe("transaction search", () => {
  const search = (params: Record<string, string>) =>
    transactionWhere(userId, filtersFromParams(cleanSearchParams(params)));

  it("matches text, includes the whole last day, and finds uncategorised rows", async () => {
    const [a, b] = [await account("A"), await account("B")];
    const food = await category("Food");
    await createTransaction(userId, entry(a.id, -100n, { vendorName: "Hi-Lo", categoryId: food.id }));
    await createTransaction(
      userId,
      entry(a.id, -200n, { description: "taxi", occurredAt: new Date(2026, 6, 31, 23, 59) })
    );
    await createTransfer(userId, move(a.id, b.id, 50n));
    const count = (p: Record<string, string>) => prisma.transaction.count({ where: search(p) });
    expect(await count({ q: "hi-lo" })).toBe(1);
    expect(await count({ from: "2026-07-31", to: "2026-07-31" })).toBe(1);
    expect(await count({ category: "none" })).toBe(1); // the taxi, not the transfer
    expect(await count({ category: food.id })).toBe(1);
    expect(await count({ from: "not-a-date", status: "bogus" })).toBe(4);
  });

  it("takes %, _ and \\ in the text as they are", async () => {
    const { id } = await account("A");
    await createTransaction(userId, entry(id, -1n, { vendorName: "a_b 5%", description: "x\\y" }));
    await createTransaction(userId, entry(id, -1n, { vendorName: "axb 5", description: "xy" }));
    for (const q of ["a_b", "%", "_", "\\", "X\\Y"]) {
      expect(await prisma.transaction.count({ where: search({ q }) }), q).toBe(1);
    }
    expect(await listVendors(userId, " A_B ", 10)).toMatchObject([{ name: "a_b 5%" }]);
  });

  it("totals each currency apart and never shows another user's rows", async () => {
    const stranger = (await createTestUser()).id;
    const theirs = await account("Theirs", "JMD", stranger);
    await createTransaction(stranger, entry(theirs.id, -999n));
    const [jmd, usd] = [await account("J"), await account("U", "USD")];
    await createTransaction(userId, entry(jmd.id, -300n));
    await createTransaction(userId, entry(jmd.id, 100n));
    await createTransaction(userId, entry(usd.id, -5n));
    expect(await transactionTotals(search({}))).toEqual([
      { currency: "JMD", in: 100, out: 300, count: 2 },
      { currency: "USD", in: 0, out: 5, count: 1 },
    ]);
    expect(await prisma.transaction.count({ where: search({ account: theirs.id }) })).toBe(0);
  });
});

describe("budget vs actual by currency", () => {
  it("never adds one currency to another", async () => {
    const [jmd, usd] = [await account("J"), await account("U", "USD")];
    const fun = await category("Fun");
    await prisma.budgetLine.create({
      data: {
        userId,
        name: "Streaming",
        categoryId: fun.id,
        amount: 2_000n,
        frequency: "monthly",
        paymentMethod: "credit",
        fundingAccountId: usd.id,
        normalizedMonthly: 2_000n,
      },
    });
    await createTransaction(userId, entry(jmd.id, -500_000n, { categoryId: fun.id }));
    await createTransaction(userId, entry(usd.id, -1_599n, { categoryId: fun.id }));
    const range = ["2026-07", new Date(2026, 6, 1), new Date(2026, 7, 1)] as const;
    expect(await budgetVsActual(userId, ...range, "JMD")).toMatchObject([
      { budgeted: 0, spent: 500_000 },
    ]);
    expect(await budgetVsActual(userId, ...range, "USD")).toMatchObject([
      { budgeted: 2_000, spent: 1_599 },
    ]);
  });
});

describe("possibleDuplicates", () => {
  it("pairs the same amount on the same account within three days", async () => {
    const [a, b] = [await account("A"), await account("B")];
    const typed = await createTransaction(userId, entry(a.id, -500n, { description: "Lunch" }));
    await createTransaction(userId, entry(b.id, -500n));
    const pending = (day: number) =>
      prisma.transaction.create({
        data: {
          accountId: a.id,
          amount: -500n,
          occurredAt: new Date(2026, 6, day, 12),
          status: "pending_review",
        },
      });
    const [near, far] = [await pending(17), await pending(25)];
    const found = await possibleDuplicates(userId, [near, far]);
    expect(found.get(near.id)).toMatchObject({ id: typed.id, name: "Lunch", status: "confirmed" });
    expect(found.has(far.id)).toBe(false);
  });
});

describe("a category's parent", () => {
  it("allows one level of the user's own categories, and no loops", async () => {
    const stranger = (await createTestUser()).id;
    const [top, child, other] = [await category("Top"), await category("Child"), await category("Other")];
    const theirs = await category("Theirs", stranger);
    await prisma.category.update({ where: { id: child.id }, data: { parentId: top.id } });
    const move = (id: string, parentId: string) => updateCategory(userId, id, { parentId });
    await expect(move(top.id, top.id)).rejects.toThrow(/own parent/);
    await expect(move(top.id, child.id)).rejects.toThrow(/top-level/);
    await expect(move(top.id, other.id)).rejects.toThrow(/subcategories/);
    const stolen = { name: "New", kind: "expense", icon: null, parentId: theirs.id } as const;
    await expect(createCategory(userId, stolen)).rejects.toThrow(/not found/);
    expect(await move(other.id, top.id)).toMatchObject({ parentId: top.id });
  });
});

describe("runningBalance", () => {
  it("keeps a transaction dated tomorrow out of today and the days before", async () => {
    const a = await account("A");
    const day = (offset: number) => {
      const now = new Date();
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12);
    };
    await createTransaction(userId, entry(a.id, -300n, { occurredAt: day(-1) }));
    await createTransaction(userId, entry(a.id, -500n, { occurredAt: day(1) }));
    expect(await runningBalance(a.id, 3)).toEqual([
      { date: localDate(day(-2)), balance: 100_000 },
      { date: localDate(day(-1)), balance: 99_700 },
      { date: localDate(day(0)), balance: 99_700 },
    ]);
  });
});

describe("an account changed at the same moment", () => {
  it("never leaves a transfer that doesn't fit its currencies", async () => {
    const [from, to] = [await account("From"), await account("To", "USD")];
    const transfer = {
      fromAccountId: from.id, toAccountId: to.id, amount: 15_000n, toAmount: 100n, occurredAt: new Date(),
      description: null, notes: null,
    };
    const [changed, sent] = await Promise.allSettled([
      updateAccount(userId, to.id, { currency: "JMD" }),
      createTransfer(userId, transfer),
    ]);
    expect(changed.status).toBe("fulfilled");
    // Whichever came first: a transfer made after the change is refused.
    if (sent.status === "rejected") expect(sent.reason.message).toContain("Both accounts are in JMD");
    await expect(createTransfer(userId, transfer)).rejects.toThrow("Both accounts are in JMD");
  });

  it("can't become a loan without loan terms", async () => {
    const { id } = await account("A");
    await expect(updateAccount(userId, id, { type: "loan" })).rejects.toThrow("loan terms");
  });
});

describe("budget history", () => {
  const line = async (categoryId: string) => ({
    name: "Gym",
    categoryId,
    amount: 5_000n,
    frequency: "monthly" as const,
    paymentMethod: "cash" as const,
    fundingAccountId: (await account("A")).id,
    billMatch: null,
  });

  it("survives moving the start day there and back", async () => {
    vi.useFakeTimers({ now: new Date(2026, 5, 10), toFake: ["Date"] });
    try {
      const gym = await category("Gym");
      const { id } = await createBudgetLine(userId, await line(gym.id));
      vi.setSystemTime(new Date(2026, 6, 4));
      await updateBudgetLine(userId, id, { amount: 6_000n });
      const budgeted = async (month: string) =>
        (await getCategoryBudgetForPeriod(userId, month, gym.id)).budgeted;
      expect([await budgeted("2026-06"), await budgeted("2026-07")]).toEqual([5_000, 6_000]);
      // 4 July is now in the period that began on 25 June, planned as things stand today.
      await updateProfile(userId, { displayName: null, budgetStartDay: 25 });
      expect(await budgeted("2026-06")).toBe(6_000);
      await updateProfile(userId, { displayName: null, budgetStartDay: 1 });
      expect([await budgeted("2026-06"), await budgeted("2026-07")]).toEqual([5_000, 6_000]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops a past month's override when moving the start day makes it the current one", async () => {
    vi.useFakeTimers({ now: new Date(2026, 6, 4), toFake: ["Date"] });
    try {
      const gym = await category("Gym");
      await createBudgetLine(userId, await line(gym.id));
      await setPeriodBudgetOverride(userId, "2026-06", gym.id, 100n);
      await updateProfile(userId, { displayName: null, budgetStartDay: 25 });
      expect((await getCategoryBudgetForPeriod(userId, "2026-06", gym.id)).budgeted).toBe(5_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't tie a category to a line that never had a past budget in it", async () => {
    const [before, after] = [await category("Gym"), await category("Health")];
    const { id } = await createBudgetLine(userId, await line(before.id));
    await prisma.budgetLineRevision.updateMany({ data: { effectivePeriod: "2020-01" } });
    await updateBudgetLine(userId, id, { categoryId: after.id });
    await deleteBudgetLine(userId, id);
    expect(await deleteCategory(userId, after.id)).toBe(0);
    await expect(deleteCategory(userId, before.id)).rejects.toThrow("other months");
    expect((await getCategoryBudgetForPeriod(userId, "2020-02", before.id)).budgeted).toBe(5_000);
  });

  it("keeps a category whose past budgets would go with it", async () => {
    const gym = await category("Gym");
    const { id } = await createBudgetLine(userId, await line(gym.id));
    await prisma.budgetLineRevision.updateMany({ data: { effectivePeriod: "2020-01" } });
    await prisma.budgetLine.delete({ where: { id } });
    await expect(deleteCategory(userId, gym.id)).rejects.toThrow("other months");
    await prisma.budgetLineRevision.deleteMany();
    expect(await deleteCategory(userId, gym.id)).toBe(0);
  });
});
