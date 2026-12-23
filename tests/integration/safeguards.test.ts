import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma, resetDb, createTestUser } from "../helpers/db";
import { applyParserRules, currencyAt } from "@/lib/email-parser";
import {
  applyScheduledBudgetChanges,
  getBudgetLinesForPeriod,
  recordBudgetLineRevision,
} from "@/lib/budget-history";
import { parseBudgetPeriodLabel, resolveBudgetPeriod, shiftBudgetPeriod } from "@/lib/period";

const session = vi.hoisted(() => ({ userId: "" }));
vi.mock("@/lib/current-user", () => ({ getUserId: async () => session.userId }));

import { POST as createTransaction } from "@/app/api/transactions/route";
import { PATCH as editTransfer } from "@/app/api/transfers/[groupId]/route";
import { POST as createLine } from "@/app/api/budget-lines/route";
import { PATCH as editLine } from "@/app/api/budget-lines/[id]/route";
import { DELETE as cancelChange } from "@/app/api/budget-lines/[id]/scheduled/[period]/route";

const req = (body: unknown) =>
  new NextRequest("http://localhost/test", { method: "POST", body: JSON.stringify(body) });

const account = (userId: string, name: string, currency = "JMD") =>
  prisma.account.create({
    data: { userId, name, type: "checking", currency, openingBalance: 0n, currentBalance: 0n },
  });
const balance = async (id: string) =>
  (await prisma.account.findUniqueOrThrow({ where: { id } })).currentBalance;

let userId: string;
beforeEach(async () => {
  await resetDb();
  userId = (await createTestUser()).id;
  session.userId = userId;
});
afterAll(() => prisma.$disconnect());

describe("currencyAt", () => {
  const at = (body: string, amount: string) =>
    currencyAt(body, body.indexOf(amount), body.indexOf(amount) + amount.length);
  it("reads a code beside the amount and ignores ordinary words", () => {
    expect(at("was charged $240.00 USD at ETS", "240.00")).toBe("USD");
    expect(at("Amount JMD 4,512.35 at HI-LO", "4,512.35")).toBe("JMD");
    expect(at("spent US$10.00 today", "10.00")).toBe("USD");
    expect(at("charged 10.00 for lunch", "10.00")).toBeNull();
    expect(at("PAID 10.00 ALL GOOD", "10.00")).toBeNull();
  });
});

describe("foreign-currency alerts", () => {
  async function parse(body: string) {
    const card = await account(userId, "Card");
    await prisma.parserRule.create({
      data: {
        userId, name: "Card", senderMatch: "bank.com", accountId: card.id,
        bodyPattern: String.raw`charged\s+\$?(?<amount>[\d,]+\.\d{2})\s*(?:JMD|USD)?\s+at\s+(?<merchant>[^,\n]+)`,
      },
    });
    const email = await prisma.rawEmail.create({
      data: { userId, fromAddress: "a@bank.com", subject: "Alert", body, receivedAt: new Date() },
    });
    expect((await applyParserRules(email)).status).toBe("parsed");
    return prisma.transaction.findFirstOrThrow();
  }

  it("estimates in the account currency and says so", async () => {
    await prisma.fxRate.create({
      data: { fromCurrency: "USD", toCurrency: "JMD", rate: 155, asOf: new Date("2026-01-01") },
    });
    const t = await parse("was charged $100.00 USD at SHOP, thanks");
    expect(t.amount).toBe(-1_550_000n);
    expect(t.notes).toContain("100.00 USD");
    expect(t.status).toBe("pending_review");
  });
  it("warns instead of converting when there is no rate", async () => {
    const t = await parse("was charged $100.00 USD at SHOP, thanks");
    expect(t.amount).toBe(-10_000n);
    expect(t.notes).toContain("not converted");
  });
  it("leaves same-currency alerts alone", async () => {
    const t = await parse("was charged $100.00 JMD at SHOP, thanks");
    expect(t.amount).toBe(-10_000n);
    expect(t.notes).toBeNull();
  });
});

describe("recording transactions", () => {
  it("stops a likely duplicate until it is allowed", async () => {
    const a = await account(userId, "Bank");
    const body = { accountId: a.id, amount: 500, direction: "out", occurredAt: "2026-06-10T12:00:00Z" };
    expect((await createTransaction(req(body))).status).toBe(201);
    const again = { ...body, occurredAt: "2026-06-12T12:00:00Z" };
    const blocked = await createTransaction(req(again));
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).duplicate).toBe(true);
    expect(await balance(a.id)).toBe(-50_000n);
    expect((await createTransaction(req({ ...again, allowDuplicate: true }))).status).toBe(201);
    // Same amount in the other direction, or outside three days, is not a duplicate.
    expect((await createTransaction(req({ ...body, direction: "in" }))).status).toBe(201);
    expect((await createTransaction(req({ ...body, occurredAt: "2026-06-20T12:00:00Z" }))).status).toBe(201);
  });

  it("records an alert that had no amount, once, for its owner only", async () => {
    const a = await account(userId, "Bank");
    const make = (owner: string) =>
      prisma.rawEmail.create({
        data: { userId: owner, fromAddress: "a@bank.com", subject: "Deposit", body: "A deposit was made", receivedAt: new Date() },
      });
    const mine = await make(userId);
    const theirs = await make((await createTestUser()).id);
    const body = { accountId: a.id, amount: 75, direction: "in", occurredAt: "2026-06-10T12:00:00Z", allowDuplicate: true };
    expect((await createTransaction(req({ ...body, rawEmailId: mine.id }))).status).toBe(201);
    expect((await prisma.rawEmail.findUniqueOrThrow({ where: { id: mine.id } })).parseStatus).toBe("parsed");
    expect((await createTransaction(req({ ...body, rawEmailId: mine.id }))).status).toBe(409);
    expect((await createTransaction(req({ ...body, rawEmailId: theirs.id }))).status).toBe(400);
    expect(await balance(a.id)).toBe(7_500n);
  });
});

describe("editing a transfer", () => {
  it("moves both sides together and fixes every balance", async () => {
    const [a, b, c] = [await account(userId, "A"), await account(userId, "B"), await account(userId, "C")];
    const leg = (accountId: string, amount: bigint) =>
      prisma.transaction.create({
        data: { accountId, amount, occurredAt: new Date("2026-06-01T12:00:00Z"), transferGroupId: "g1", notes: "keep" },
      });
    await leg(a.id, -10_000n);
    await leg(b.id, 10_000n);
    const body = { fromAccountId: a.id, toAccountId: c.id, amount: 250, occurredAt: "2026-06-03T12:00:00Z" };
    const params = { params: Promise.resolve({ groupId: "g1" }) };
    expect((await editTransfer(req(body), params)).status).toBe(200);
    expect(await balance(a.id)).toBe(-25_000n);
    expect(await balance(b.id)).toBe(0n);
    expect(await balance(c.id)).toBe(25_000n);
    const legs = await prisma.transaction.findMany({ where: { transferGroupId: "g1" } });
    expect(legs.every((l) => l.occurredAt.toISOString().startsWith("2026-06-03") && l.notes === "keep")).toBe(true);

    session.userId = (await createTestUser()).id;
    expect((await editTransfer(req(body), params)).status).toBe(404);
  });
});

describe("scheduled budget changes", () => {
  const current = resolveBudgetPeriod(1).label;
  const next = shiftBudgetPeriod(current, 1);
  const nextStart = parseBudgetPeriodLabel(next, 1)!.start;
  const plan = async (label: string) =>
    (await getBudgetLinesForPeriod(userId, label)).map((l) => [l.name, l.amount]);

  async function setup() {
    const a = await account(userId, "Bank");
    const cat = await prisma.category.create({ data: { userId, name: "Food", kind: "expense" } });
    const input = {
      name: "Groceries", categoryId: cat.id, amount: 100, frequency: "monthly",
      paymentMethod: "cash", fundingAccountId: a.id,
    };
    const { budgetLine } = await (await createLine(req(input))).json();
    return { input, id: budgetLine.id as string, params: { params: Promise.resolve({ id: budgetLine.id as string }) } };
  }
  const line = (id: string) => prisma.budgetLine.findUniqueOrThrow({ where: { id } });

  it("changes nothing now, then takes effect when the period starts", async () => {
    const { id, params } = await setup();
    expect((await editLine(req({ amount: 150, effectivePeriod: next }), params)).status).toBe(200);
    await applyScheduledBudgetChanges(userId, 1);
    expect((await line(id)).amount).toBe(10_000n);
    expect(await plan(current)).toEqual([["Groceries", 10_000]]);
    expect(await plan(next)).toEqual([["Groceries", 15_000]]);

    await applyScheduledBudgetChanges(userId, 1, nextStart);
    expect((await line(id)).amount).toBe(15_000n);
    expect((await line(id)).normalizedMonthly).toBe(15_000n);
    expect(await plan(current)).toEqual([["Groceries", 10_000]]);

    // An edit made after the change took effect must not be undone by it.
    const edited = await prisma.budgetLine.update({
      where: { id }, data: { amount: 17_000n, normalizedMonthly: 17_000n },
    });
    await recordBudgetLineRevision(prisma, edited, next);
    await applyScheduledBudgetChanges(userId, 1, nextStart);
    expect((await line(id)).amount).toBe(17_000n);
  });

  it("schedules pauses and new lines, and can cancel", async () => {
    const { input, params } = await setup();
    await editLine(req({ active: false, effectivePeriod: next }), params);
    const created = await createLine(req({ ...input, name: "Service", amount: 20, effectivePeriod: next }));
    expect(created.status).toBe(201);
    expect(await plan(current)).toEqual([["Groceries", 10_000]]);
    expect(await plan(next)).toEqual([["Service", 2_000]]);
    const { id } = await params.params;
    const cancel = (period: string) => cancelChange(req({}), { params: Promise.resolve({ id, period }) });
    expect((await cancel(next)).status).toBe(200);
    expect((await cancel(current)).status).toBe(409);
    expect(await plan(next)).toEqual([["Groceries", 10_000], ["Service", 2_000]]);
  });

  it("rejects past, current and far periods, and loan or bill settings", async () => {
    const { params } = await setup();
    for (const effectivePeriod of [current, shiftBudgetPeriod(current, -1), shiftBudgetPeriod(current, 13)]) {
      expect((await editLine(req({ amount: 5, effectivePeriod }), params)).status).toBe(400);
    }
    expect((await editLine(req({ dueDate: "2027-01-01", effectivePeriod: next }), params)).status).toBe(400);
  });
});
