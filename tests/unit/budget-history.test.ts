import { describe, it, expect } from "vitest";
import {
  resolveEffectiveBudgetLines,
  type BudgetLineRevisionRecord,
  type CurrentBudgetLineFallback,
} from "@/lib/budget-history-shared";

function rev(overrides: Partial<BudgetLineRevisionRecord> & Pick<BudgetLineRevisionRecord, "budgetLineId" | "effectivePeriod">): BudgetLineRevisionRecord {
  return {
    name: "Utilities",
    categoryId: "cat-util",
    amount: 800_000,
    frequency: "monthly",
    paymentMethod: "cash",
    fundingAccountId: "acct-1",
    fundingAccountCurrency: "JMD",
    normalizedMonthly: 800_000,
    active: true,
    ...overrides,
  };
}

describe("resolveEffectiveBudgetLines", () => {
  it("does not apply a newly added budget line retroactively to earlier periods", () => {
    const revisions = [
      rev({ budgetLineId: "util", effectivePeriod: "2026-08", name: "Utilities", normalizedMonthly: 800_000 }),
      rev({
        budgetLineId: "misc",
        effectivePeriod: "2026-11",
        name: "Miscellaneous",
        categoryId: "cat-misc",
        amount: 10_000_000,
        normalizedMonthly: 10_000_000,
      }),
    ];

    const oct = resolveEffectiveBudgetLines(revisions, [], "2026-10");
    expect(oct.map((l) => l.name)).toEqual(["Utilities"]);

    const nov = resolveEffectiveBudgetLines(revisions, [], "2026-11");
    expect(nov.map((l) => l.name)).toEqual(["Miscellaneous", "Utilities"]);

    const jul = resolveEffectiveBudgetLines(revisions, [], "2026-07");
    expect(jul).toEqual([]);
  });

  it("keeps earlier periods at the previous amount after a mid-year edit", () => {
    // Deliberately unsorted to verify period ordering is independent of input order.
    const revisions = [
      rev({ budgetLineId: "util", effectivePeriod: "2026-12", normalizedMonthly: 1_200_000 }),
      rev({ budgetLineId: "util", effectivePeriod: "2026-07", normalizedMonthly: 800_000 }),
      rev({ budgetLineId: "util", effectivePeriod: "2026-11", normalizedMonthly: 1_000_000 }),
    ];

    expect(resolveEffectiveBudgetLines(revisions, [], "2026-10")[0].normalizedMonthly).toBe(800_000);
    expect(resolveEffectiveBudgetLines(revisions, [], "2026-11")[0].normalizedMonthly).toBe(1_000_000);
    expect(resolveEffectiveBudgetLines(revisions, [], "2026-12")[0].normalizedMonthly).toBe(1_200_000);
    expect(resolveEffectiveBudgetLines(revisions, [], "2027-01")[0].normalizedMonthly).toBe(1_200_000);
  });

  it("handles pausing, resuming, deleting, and moving categories across periods", () => {
    const revisions = [
      rev({ budgetLineId: "gym", effectivePeriod: "2026-08", name: "Gym", categoryId: "cat-health", normalizedMonthly: 500_000 }),
      rev({ budgetLineId: "gym", effectivePeriod: "2026-10", name: "Gym", categoryId: "cat-health", normalizedMonthly: 500_000, active: false }),
      rev({ budgetLineId: "gym", effectivePeriod: "2026-11", name: "Gym", categoryId: "cat-health", normalizedMonthly: 600_000, active: true }),
      rev({ budgetLineId: "gym", effectivePeriod: "2026-12", name: "Gym", categoryId: "cat-health", normalizedMonthly: 0, active: false }),
      rev({ budgetLineId: "net", effectivePeriod: "2026-08", name: "Internet", categoryId: "cat-util", normalizedMonthly: 450_000 }),
      rev({ budgetLineId: "net", effectivePeriod: "2026-11", name: "Internet", categoryId: "cat-subs", normalizedMonthly: 450_000 }),
    ];

    const sep = resolveEffectiveBudgetLines(revisions, [], "2026-09");
    expect(sep.map((l) => [l.name, l.categoryId, l.normalizedMonthly])).toEqual([
      ["Gym", "cat-health", 500_000],
      ["Internet", "cat-util", 450_000],
    ]);

    const oct = resolveEffectiveBudgetLines(revisions, [], "2026-10");
    expect(oct.map((l) => [l.name, l.categoryId, l.normalizedMonthly])).toEqual([
      ["Internet", "cat-util", 450_000],
    ]);

    const nov = resolveEffectiveBudgetLines(revisions, [], "2026-11");
    expect(nov.map((l) => [l.name, l.categoryId, l.normalizedMonthly])).toEqual([
      ["Gym", "cat-health", 600_000],
      ["Internet", "cat-subs", 450_000],
    ]);

    const dec = resolveEffectiveBudgetLines(revisions, [], "2026-12");
    expect(dec.map((l) => [l.name, l.categoryId, l.normalizedMonthly])).toEqual([
      ["Internet", "cat-subs", 450_000],
    ]);
  });

  it("falls back to current lines only when a line has no revisions at all", () => {
    const currentLines: CurrentBudgetLineFallback[] = [
      {
        id: "unversioned",
        name: "Rent",
        categoryId: "cat-housing",
        amount: 15_000_000,
        frequency: "monthly",
        paymentMethod: "cash",
        fundingAccountId: "acct-1",
        fundingAccountCurrency: "JMD",
        normalizedMonthly: 15_000_000,
        active: true,
      },
      {
        id: "versioned-future",
        name: "Misc",
        categoryId: "cat-misc",
        amount: 10_000_000,
        frequency: "monthly",
        paymentMethod: "cash",
        fundingAccountId: "acct-1",
        fundingAccountCurrency: "JMD",
        normalizedMonthly: 10_000_000,
        active: true,
      },
    ];
    const revisions = [
      rev({
        budgetLineId: "versioned-future",
        effectivePeriod: "2026-11",
        name: "Misc",
        categoryId: "cat-misc",
        normalizedMonthly: 10_000_000,
      }),
    ];

    const oct = resolveEffectiveBudgetLines(revisions, currentLines, "2026-10");
    expect(oct.map((l) => l.name)).toEqual(["Rent"]);
  });
});
