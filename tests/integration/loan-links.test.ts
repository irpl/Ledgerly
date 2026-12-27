import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { prisma, resetDb, createTestUser } from "../helpers/db";
import {
  nextLoanLinkedFrom,
  startOfToday,
  syncLoanPayments,
} from "@/lib/loan-links";
import { recomputeBalances, updateAccount } from "@/lib/accounts";
import { createBudgetLine, resyncLoanCategories, updateBudgetLine } from "@/lib/budget";
import { deleteTransaction } from "@/lib/ledger";

const syncLoanPayment = (id: string) =>
  prisma.$transaction(async (tx) => recomputeBalances(tx, await syncLoanPayments(tx, { id })));
const resync = (userId: string, categoryId: string) =>
  prisma.$transaction((tx) => resyncLoanCategories(tx, userId, [categoryId]));

describe("loan-linked budget lines", () => {
  beforeEach(resetDb);
  afterAll(() => prisma.$disconnect());

  async function setup(opts: { countPast?: boolean } = {}) {
    const user = await createTestUser();
    const checking = await prisma.account.create({
      data: { userId: user.id, name: "NCB", type: "checking", currency: "JMD" },
    });
    const loan = await prisma.account.create({
      data: {
        userId: user.id,
        name: "Car loan",
        type: "loan",
        currency: "JMD",
        openingBalance: -100_000_000n,
        currentBalance: -100_000_000n,
      },
    });
    const category = await prisma.category.create({
      data: { userId: user.id, name: "Car payment", kind: "expense" },
    });
    const other = await prisma.category.create({
      data: { userId: user.id, name: "Groceries", kind: "expense" },
    });
    const line = await prisma.budgetLine.create({
      data: {
        userId: user.id,
        name: "Car loan payment",
        categoryId: category.id,
        amount: 4_500_000n,
        frequency: "monthly",
        paymentMethod: "cash",
        fundingAccountId: checking.id,
        normalizedMonthly: 4_500_000n,
        loanAccountId: loan.id,
        loanLinkedFrom: nextLoanLinkedFrom(null, loan.id, opts.countPast ?? false),
      },
    });
    return { user, checking, loan, category, other, line };
  }

  function spend(
    accountId: string,
    categoryId: string | null,
    amount: bigint,
    extra: { status?: "confirmed" | "pending_review"; occurredAt?: Date } = {}
  ) {
    return prisma.transaction.create({
      data: {
        accountId,
        categoryId,
        amount,
        occurredAt: extra.occurredAt ?? new Date(),
        status: extra.status ?? "confirmed",
      },
    });
  }

  async function loanBalance(id: string) {
    return (await prisma.account.findUniqueOrThrow({ where: { id } })).currentBalance;
  }

  it("mirrors a confirmed payment in the linked category onto the loan", async () => {
    const { checking, loan, category } = await setup();
    const tx = await spend(checking.id, category.id, -4_500_000n);
    await syncLoanPayment(tx.id);

    const mirror = await prisma.transaction.findFirstOrThrow({ where: { loanSourceId: tx.id } });
    expect(mirror.accountId).toBe(loan.id);
    expect(mirror.amount).toBe(4_500_000n);
    // Its own transfer group keeps it out of income/expense rollups.
    expect(mirror.transferGroupId).not.toBeNull();
    expect(await loanBalance(loan.id)).toBe(-95_500_000n);
  });

  it("splits payments, charging each loan a month's interest on what it still owes", async () => {
    const { user, checking, loan, category, line } = await setup({ countPast: true });
    await prisma.loanDetails.create({
      data: {
        accountId: loan.id,
        loanKind: "auto",
        originalPrincipal: 120_000_000n,
        interestRate: 12,
        termMonths: 60,
        startDate: new Date("2025-01-01"),
        monthlyPayment: 4_000_000n,
      },
    });
    const savings = await prisma.account.create({
      data: { userId: user.id, name: "Savings", type: "savings", currency: "JMD" },
    });
    // Recorded newest first; the re-sync still has to work oldest first.
    const second = await spend(checking.id, category.id, -4_500_000n, { occurredAt: new Date("2026-10-15") });
    const first = await spend(checking.id, category.id, -4_500_000n, { occurredAt: new Date("2026-09-15") });
    const loanSplits = [
      { accountId: loan.id, amount: 4_000_000n },
      { accountId: savings.id, amount: 500_000n },
    ];
    await updateBudgetLine(user.id, line.id, { loanSplits });
    await resync(user.id, category.id);

    const interest = await prisma.transaction.findFirstOrThrow({
      where: { loanSourceId: first.id, amount: { lt: 0 } },
    });
    expect(interest.amount).toBe(-1_000_000n);
    expect(await prisma.transaction.count({ where: { loanSourceId: second.id } })).toBe(3);
    expect(await loanBalance(loan.id)).toBe(-93_970_000n);
    expect(await loanBalance(savings.id)).toBe(1_000_000n);

    await deleteTransaction(user.id, second.id);
    expect(await loanBalance(loan.id)).toBe(-97_000_000n);
    expect(await loanBalance(savings.id)).toBe(500_000n);

    // Without the split, the whole payment is the loan's again.
    await updateBudgetLine(user.id, line.id, { loanSplits: [] });
    expect(await loanBalance(loan.id)).toBe(-95_500_000n);
    expect(await loanBalance(savings.id)).toBe(0n);
  });

  it("refuses a split that misses the loan, pays itself or uses someone else's account", async () => {
    const { user, checking, loan, line } = await setup();
    const theirs = await prisma.account.create({
      data: { userId: (await createTestUser()).id, name: "Theirs", type: "savings", currency: "JMD" },
    });
    const dollars = await prisma.account.create({
      data: { userId: user.id, name: "Dollars", type: "savings", currency: "USD" },
    });
    const split = (...ids: string[]) =>
      updateBudgetLine(user.id, line.id, {
        loanSplits: ids.map((accountId) => ({ accountId, amount: 1n })),
      });
    await expect(split(dollars.id)).rejects.toThrow("include the loan");
    await expect(split(loan.id, loan.id)).rejects.toThrow("once");
    await expect(split(loan.id, checking.id)).rejects.toThrow("account that pays");
    await expect(split(loan.id, theirs.id)).rejects.toThrow("your own accounts");
    await expect(split(loan.id, dollars.id)).rejects.toThrow("one currency");
    await split(loan.id);
    // Taking the loan off the line takes its split along.
    expect((await updateBudgetLine(user.id, line.id, { loanAccountId: null })).loanSplits).toEqual([]);
  });

  it("waits for a pending transaction to be confirmed", async () => {
    const { checking, loan, category } = await setup();
    const tx = await spend(checking.id, category.id, -4_500_000n, { status: "pending_review" });
    await syncLoanPayment(tx.id);
    expect(await prisma.transaction.count({ where: { loanSourceId: tx.id } })).toBe(0);

    await prisma.transaction.update({ where: { id: tx.id }, data: { status: "confirmed" } });
    await syncLoanPayment(tx.id);
    expect(await loanBalance(loan.id)).toBe(-95_500_000n);
  });

  it("follows edits to the source and drops the payment when recategorised", async () => {
    const { checking, loan, category, other } = await setup();
    const tx = await spend(checking.id, category.id, -4_500_000n);
    await syncLoanPayment(tx.id);

    await prisma.transaction.update({ where: { id: tx.id }, data: { amount: -5_000_000n } });
    await syncLoanPayment(tx.id);
    expect(await loanBalance(loan.id)).toBe(-95_000_000n);

    await prisma.transaction.update({ where: { id: tx.id }, data: { categoryId: other.id } });
    await syncLoanPayment(tx.id);
    expect(await prisma.transaction.count({ where: { loanSourceId: tx.id } })).toBe(0);
    expect(await loanBalance(loan.id)).toBe(-100_000_000n);
  });

  it("removes the payment when the source is deleted", async () => {
    const { user, checking, loan, category } = await setup();
    const tx = await spend(checking.id, category.id, -4_500_000n);
    await syncLoanPayment(tx.id);
    await deleteTransaction(user.id, tx.id);
    expect(await loanBalance(loan.id)).toBe(-100_000_000n);
  });

  it("ignores refunds and other categories", async () => {
    const { checking, loan, category, other } = await setup();
    const refund = await spend(checking.id, category.id, 1_000n);
    const groceries = await spend(checking.id, other.id, -2_000n);
    await syncLoanPayment(refund.id);
    await syncLoanPayment(groceries.id);
    expect(await loanBalance(loan.id)).toBe(-100_000_000n);
  });

  it("makes no new payments while the line is paused and catches up on resume", async () => {
    const { user, checking, loan, category, line } = await setup();
    const before = await spend(checking.id, category.id, -4_500_000n);
    await syncLoanPayment(before.id);

    await prisma.budgetLine.update({ where: { id: line.id }, data: { active: false } });
    await resync(user.id, category.id);
    // The payment made before the pause stays.
    expect(await loanBalance(loan.id)).toBe(-95_500_000n);

    const during = await spend(checking.id, category.id, -1_000_000n);
    await syncLoanPayment(during.id);
    expect(await prisma.transaction.count({ where: { loanSourceId: during.id } })).toBe(0);
    expect(await loanBalance(loan.id)).toBe(-95_500_000n);

    await prisma.budgetLine.update({ where: { id: line.id }, data: { active: true } });
    await resync(user.id, category.id);
    expect(await loanBalance(loan.id)).toBe(-94_500_000n);
  });

  it("only counts transactions from the link date unless past ones are included", async () => {
    const { user, checking, loan, category, line } = await setup({ countPast: false });
    const lastMonth = new Date(startOfToday().getTime() - 30 * 86_400_000);
    const old = await spend(checking.id, category.id, -4_500_000n, { occurredAt: lastMonth });
    await syncLoanPayment(old.id);
    expect(await loanBalance(loan.id)).toBe(-100_000_000n);

    // Ticking "count past transactions" later picks the old one up.
    await prisma.budgetLine.update({
      where: { id: line.id },
      data: { loanLinkedFrom: nextLoanLinkedFrom(line, loan.id, true) },
    });
    await resync(user.id, category.id);
    expect(await loanBalance(loan.id)).toBe(-95_500_000n);

    // Unlinking removes every mirrored payment.
    await prisma.budgetLine.update({
      where: { id: line.id },
      data: { loanAccountId: null, loanLinkedFrom: null },
    });
    await resync(user.id, category.id);
    expect(await loanBalance(loan.id)).toBe(-100_000_000n);
  });

  it("takes the payments back when the loan changes currency or stops being a loan", async () => {
    const { user, checking, loan, category, line } = await setup();
    const tx = await spend(checking.id, category.id, -4_500_000n);
    await syncLoanPayment(tx.id);
    await updateAccount(user.id, checking.id, { currency: "USD" });
    expect(await loanBalance(loan.id)).toBe(-100_000_000n);
    await updateAccount(user.id, checking.id, { currency: "JMD" });
    expect(await loanBalance(loan.id)).toBe(-95_500_000n);

    await updateAccount(user.id, loan.id, { type: "checking" });
    expect(await loanBalance(loan.id)).toBe(-100_000_000n);
    expect(await prisma.budgetLine.findUniqueOrThrow({ where: { id: line.id } })).toMatchObject({
      loanAccountId: null,
      loanLinkedFrom: null,
    });
  });

  it("keeps the original link date when the box stays unticked", () => {
    const linked = new Date("2026-09-01T05:00:00Z");
    expect(nextLoanLinkedFrom({ loanAccountId: "a", loanLinkedFrom: linked }, "a", false)).toBe(linked);
    expect(nextLoanLinkedFrom({ loanAccountId: "a", loanLinkedFrom: linked }, "b", false)).toEqual(
      startOfToday()
    );
    expect(nextLoanLinkedFrom(null, null, true)).toBeNull();
  });

  it("requires a loan-linked line to own its category", async () => {
    const { user, checking, loan, category, line } = await setup();
    // A second line on the same category is refused, linked or not.
    const add = (loanAccountId: string | null) =>
      createBudgetLine(user.id, {
        name: "Fuel", categoryId: category.id, amount: 100n, frequency: "monthly",
        paymentMethod: "cash", fundingAccountId: checking.id, loanAccountId, billMatch: null,
      });
    const shared = '"Fuel" and "Car loan payment" would both use the category "Car payment"';
    await expect(add(null)).rejects.toThrow(shared);
    await expect(add(loan.id)).rejects.toThrow(shared);
    expect(await prisma.budgetLine.count()).toBe(1);
    // The line itself is fine, and only loan accounts can be linked.
    await updateBudgetLine(user.id, line.id, { loanAccountId: loan.id });
    await expect(updateBudgetLine(user.id, line.id, { loanAccountId: checking.id })).rejects.toThrow(
      /loan accounts/
    );
  });
});
