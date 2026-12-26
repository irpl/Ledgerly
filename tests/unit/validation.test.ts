import { describe, it, expect } from "vitest";
import {
  accountInput,
  transactionInput,
  transferInput,
  parserRuleInput,
  budgetLineInput,
  instant,
  instantEnd,
} from "@/lib/validation";

describe("accountInput", () => {
  it("uppercases the currency", () => {
    const parsed = accountInput.parse({
      name: "NCB",
      type: "checking",
      currency: "jmd",
      openingBalance: 100,
    });
    expect(parsed.currency).toBe("JMD");
  });

  it("rejects unknown account types", () => {
    expect(
      accountInput.safeParse({ name: "x", type: "bitcoin", currency: "JMD", openingBalance: 0 })
        .success
    ).toBe(false);
  });
});

describe("transactionInput", () => {
  it("requires a positive amount (sign comes from direction)", () => {
    const base = { accountId: "a", direction: "out", occurredAt: "2026-07-02T10:00:00" };
    expect(transactionInput.safeParse({ ...base, amount: -5 }).success).toBe(false);
    expect(transactionInput.safeParse({ ...base, amount: 0 }).success).toBe(false);
    expect(transactionInput.safeParse({ ...base, amount: 5 }).success).toBe(true);
  });
});

describe("transferInput", () => {
  it("rejects same-account transfers", () => {
    const result = transferInput.safeParse({
      fromAccountId: "a",
      toAccountId: "a",
      amount: 100,
      occurredAt: "2026-07-02T10:00:00",
    });
    expect(result.success).toBe(false);
  });
});

describe("parserRuleInput", () => {
  const base = {
    name: "rule",
    senderMatch: "bank.com",
    accountId: "a",
    defaultDirection: "outflow",
  };

  it("requires a named amount group in the body pattern", () => {
    expect(
      parserRuleInput.safeParse({ ...base, bodyPattern: String.raw`debited [\d,.]+` }).success
    ).toBe(false);
    expect(
      parserRuleInput.safeParse({ ...base, bodyPattern: String.raw`(?<amount>[\d,.]+)` }).success
    ).toBe(true);
  });

  it("rejects invalid regex", () => {
    expect(
      parserRuleInput.safeParse({ ...base, bodyPattern: "(?<amount>[unclosed" }).success
    ).toBe(false);
  });
});

describe("budgetLineInput", () => {
  it("accepts the full frequency enum", () => {
    for (const frequency of ["weekly", "biweekly", "monthly", "bimonthly", "quarterly", "semiannual", "annual"]) {
      expect(
        budgetLineInput.safeParse({
          name: "x",
          categoryId: "c",
          amount: 10,
          frequency,
          paymentMethod: "cash",
          fundingAccountId: "a",
        }).success
      ).toBe(true);
    }
  });
});

describe("budget line due date", () => {
  const base = {
    name: "Electricity",
    categoryId: "c",
    amount: 12000,
    frequency: "monthly",
    paymentMethod: "cash",
    fundingAccountId: "a",
  };
  it("accepts a real date and rejects typos", async () => {
    const { budgetLineInput } = await import("@/lib/validation");
    expect(budgetLineInput.safeParse({ ...base, dueDate: "2026-11-25" }).success).toBe(true);
    expect(budgetLineInput.safeParse({ ...base, dueDate: "0026-11-25" }).success).toBe(false);
    expect(budgetLineInput.safeParse({ ...base, dueDate: "2026-02-30" }).success).toBe(false);
    expect(budgetLineInput.partial().parse({ billMatch: "" }).billMatch).toBeNull();
    expect(budgetLineInput.partial().parse({}).billMatch).toBeUndefined();
  });
});

describe("dates", () => {
  it("reads a bare date as local midnight, and as the end of its day for an upper bound", () => {
    expect(instant.parse("2026-07-02")).toEqual(new Date(2026, 6, 2));
    expect(instantEnd.parse("2026-07-02")).toEqual(new Date(2026, 6, 3));
    // An upper bound with a time still includes that exact moment.
    expect(+instantEnd.parse("2026-07-02T12:00:00Z")).toBe(Date.UTC(2026, 6, 2, 12) + 1);
  });

  it("refuses what isn't a date, or has a mistyped year", () => {
    for (const text of ["", "soon", "2026-02-30", "0026-07-02", "20266-07-02"]) {
      expect(instant.safeParse(text).success, text).toBe(false);
    }
  });
});

describe("amounts", () => {
  const amount = (value: unknown) => transactionInput.shape.amount.safeParse(value);
  it("become whole cents, at least one and never past what a number holds exactly", () => {
    expect(amount(4512.35).data).toBe(451235n);
    expect(amount(0.001).success).toBe(false);
    expect(amount(1e13).success).toBe(false);
  });
});
