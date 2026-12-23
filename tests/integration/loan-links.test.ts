import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { prisma, resetDb, createTestUser } from "../helpers/db";
import {
  loanLinkConflict,
  loanSplitError,
  nextLoanLinkedFrom,
  removeLoanPayment,
  resyncLoanCategories,
  startOfToday,
  syncLoanPayment,
} from "@/lib/loan-links";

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
    await prisma.budgetLineSplit.createMany({
      data: [
        { budgetLineId: line.id, accountId: loan.id, amount: 4_000_000n },
        { budgetLineId: line.id, accountId: savings.id, amount: 500_000n },
      ],
    });
    // Recorded newest first; the re-sync still has to work oldest first.
    const second = await spend(checking.id, category.id, -4_500_000n, { occurredAt: new Date("2026-10-15") });
    const first = await spend(checking.id, category.id, -4_500_000n, { occurredAt: new Date("2026-09-15") });
    await resyncLoanCategories(user.id, [category.id]);
    await resyncLoanCategories(user.id, [category.id]);

    const interest = await prisma.transaction.findFirstOrThrow({
      where: { loanSourceId: first.id, amount: { lt: 0 } },
    });
    expect(interest.amount).toBe(-1_000_000n);
    expect(await prisma.transaction.count({ where: { loanSourceId: second.id } })).toBe(3);
    expect(await loanBalance(loan.id)).toBe(-93_970_000n);
    expect(await loanBalance(savings.id)).toBe(1_000_000n);

    await removeLoanPayment(second.id);
    expect(await loanBalance(loan.id)).toBe(-97_000_000n);
    expect(await loanBalance(savings.id)).toBe(500_000n);
  });

  it("rejects splits that miss the loan or use someone else's account", async () => {
    const { user, checking, loan } = await setup();
    const stranger = await createTestUser();
    const theirs = await prisma.account.create({
      data: { userId: stranger.id, name: "Theirs", type: "savings", currency: "JMD" },
    });
    const line = { loanAccountId: loan.id, fundingAccountId: checking.id };
    expect(await loanSplitError(user.id, line, [{ accountId: loan.id, amount: 1 }])).toBeNull();
    expect(await loanSplitError(user.id, line, [{ accountId: theirs.id, amount: 1 }])).toMatch(/include the loan/);
    expect(
      await loanSplitError(user.id, line, [
        { accountId: loan.id, amount: 1 },
        { accountId: theirs.id, amount: 1 },
      ])
    ).toMatch(/your own accounts/);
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
    const { checking, loan, category } = await setup();
    const tx = await spend(checking.id, category.id, -4_500_000n);
    await syncLoanPayment(tx.id);
    await removeLoanPayment(tx.id);
    await prisma.transaction.delete({ where: { id: tx.id } });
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
    await resyncLoanCategories(user.id, [category.id]);
    // The payment made before the pause stays.
    expect(await loanBalance(loan.id)).toBe(-95_500_000n);

    const during = await spend(checking.id, category.id, -1_000_000n);
    await syncLoanPayment(during.id);
    expect(await prisma.transaction.count({ where: { loanSourceId: during.id } })).toBe(0);
    expect(await loanBalance(loan.id)).toBe(-95_500_000n);

    await prisma.budgetLine.update({ where: { id: line.id }, data: { active: true } });
    await resyncLoanCategories(user.id, [category.id]);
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
    await resyncLoanCategories(user.id, [category.id]);
    expect(await loanBalance(loan.id)).toBe(-95_500_000n);

    // Unlinking removes every mirrored payment.
    await prisma.budgetLine.update({
      where: { id: line.id },
      data: { loanAccountId: null, loanLinkedFrom: null },
    });
    await resyncLoanCategories(user.id, [category.id]);
    expect(await loanBalance(loan.id)).toBe(-100_000_000n);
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
    expect(
      await loanLinkConflict(user.id, { categoryId: category.id, loanAccountId: null })
    ).toMatch(/pays down a loan/);
    expect(
      await loanLinkConflict(user.id, { categoryId: category.id, loanAccountId: loan.id })
    ).toMatch(/already uses this category/);
    // The line itself is fine, and only loan accounts can be linked.
    expect(
      await loanLinkConflict(user.id, { id: line.id, categoryId: category.id, loanAccountId: loan.id })
    ).toBeNull();
    expect(
      await loanLinkConflict(user.id, { id: line.id, categoryId: category.id, loanAccountId: checking.id })
    ).toMatch(/loan accounts/);
  });
});
