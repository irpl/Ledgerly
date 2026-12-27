import { describe, it, expect, beforeEach, afterAll, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma, resetDb, createTestUser } from "../helpers/db";
import { applyParserRules, currencyAt } from "@/lib/email-parser";
import { applyScheduledBudgetChanges } from "@/lib/budget";
import { budgetsForPeriods } from "@/lib/budget-history";
import { updateProfile } from "@/lib/profile";

const session = vi.hoisted(() => ({ userId: "" }));
vi.mock("@/lib/current-user", () => ({ getUserId: async () => session.userId }));

import { POST as createTransaction } from "@/app/api/transactions/route";
import { POST as createLine } from "@/app/api/budget-lines/route";
import { PATCH as editLine } from "@/app/api/budget-lines/[id]/route";
import { DELETE as cancelChange } from "@/app/api/budget-lines/[id]/scheduled/route";

const none = { params: Promise.resolve({}) };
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
    expect((await createTransaction(req(body), none)).status).toBe(201);
    const again = { ...body, occurredAt: "2026-06-12T12:00:00Z" };
    const blocked = await createTransaction(req(again), none);
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).issues[0].field).toBe("allowDuplicate");
    expect(await balance(a.id)).toBe(-50_000n);
    expect((await createTransaction(req({ ...again, allowDuplicate: true }), none)).status).toBe(201);
    // Same amount in the other direction, or outside three days, is not a duplicate.
    expect((await createTransaction(req({ ...body, direction: "in" }), none)).status).toBe(201);
    expect((await createTransaction(req({ ...body, occurredAt: "2026-06-20T12:00:00Z" }), none)).status).toBe(201);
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
    expect((await createTransaction(req({ ...body, rawEmailId: mine.id }), none)).status).toBe(201);
    expect((await prisma.rawEmail.findUniqueOrThrow({ where: { id: mine.id } })).parseStatus).toBe("parsed");
    expect((await createTransaction(req({ ...body, rawEmailId: mine.id }), none)).status).toBe(409);
    expect((await createTransaction(req({ ...body, rawEmailId: theirs.id }), none)).status).toBe(404);
    expect(await balance(a.id)).toBe(7_500n);
  });
});

describe("scheduled budget changes", () => {
  beforeEach(() => void vi.useFakeTimers({ now: new Date(2026, 5, 10), toFake: ["Date"] }));
  afterEach(() => void vi.useRealTimers());

  /** What the lines are planned at in a period, in name order. */
  async function plan(label: string) {
    const [{ lines }] = await budgetsForPeriods(userId, [label]);
    return lines.map((l) => [l.name, l.normalizedMonthly]).sort();
  }
  const line = (id: string) => prisma.budgetLine.findUniqueOrThrow({ where: { id } });
  /** The user's first request on `day`. */
  async function on(day: Date, startDay = 1) {
    vi.setSystemTime(day);
    await applyScheduledBudgetChanges(userId, startDay);
  }

  async function setup() {
    const a = await account(userId, "Bank");
    const cat = await prisma.category.create({ data: { userId, name: "Food", kind: "expense" } });
    const input = {
      name: "Groceries", categoryId: cat.id, amount: 100, frequency: "monthly",
      paymentMethod: "cash", fundingAccountId: a.id,
    };
    const { budgetLine } = await (await createLine(req(input), none)).json();
    const id = budgetLine.id as string;
    const params = { params: Promise.resolve({ id }) };
    return {
      input,
      id,
      edit: async (body: object) => (await editLine(req(body), params)).status,
      cancel: async (period: string) => (await cancelChange(req({ period }), params)).status,
    };
  }

  it("changes nothing now, then takes effect when the period starts", async () => {
    const { id, edit } = await setup();
    expect(await edit({ amount: 150, effectivePeriod: "2026-07" })).toBe(200);
    await on(new Date(2026, 5, 30));
    expect((await line(id)).amount).toBe(10_000n);
    expect(await plan("2026-06")).toEqual([["Groceries", 10_000]]);
    expect(await plan("2026-07")).toEqual([["Groceries", 15_000]]);

    await on(new Date(2026, 6, 1));
    expect(await line(id)).toMatchObject({ amount: 15_000n, normalizedMonthly: 15_000n });
    expect(await plan("2026-06")).toEqual([["Groceries", 10_000]]);

    // An edit made after the change took effect must not be undone by it.
    await edit({ amount: 170 });
    await on(new Date(2026, 6, 2));
    expect((await line(id)).amount).toBe(17_000n);
  });

  it("schedules pauses and new lines, and can cancel", async () => {
    const { input, edit, cancel } = await setup();
    await edit({ active: false, effectivePeriod: "2026-07" });
    const later = { ...input, name: "Service", amount: 20, effectivePeriod: "2026-07" };
    expect((await createLine(req(later), none)).status).toBe(201);
    expect(await plan("2026-06")).toEqual([["Groceries", 10_000]]);
    expect(await plan("2026-07")).toEqual([["Service", 2_000]]);
    expect(await cancel("2026-07")).toBe(200);
    expect(await cancel("2026-06")).toBe(409);
    expect(await plan("2026-07")).toEqual([["Groceries", 10_000], ["Service", 2_000]]);
  });

  it("keeps an edit made now, or sooner, when a later change to something else starts", async () => {
    const { id, edit, cancel } = await setup();
    await edit({ active: false, effectivePeriod: "2026-09" });
    await edit({ amount: 150, effectivePeriod: "2026-08" });
    await edit({ name: "Food shop" });
    expect(await plan("2026-08")).toEqual([["Food shop", 15_000]]);
    expect(await plan("2026-09")).toEqual([]);
    await on(new Date(2026, 9, 1));
    expect(await line(id)).toMatchObject({ name: "Food shop", amount: 15_000n, active: false });

    // Cancelling takes the change out of the ones after it too.
    await edit({ amount: 300, active: true, effectivePeriod: "2026-11" });
    await edit({ name: "Shop", effectivePeriod: "2026-12" });
    await cancel("2026-11");
    expect(await plan("2026-12")).toEqual([]);
    expect((await line(id)).amount).toBe(15_000n);
  });

  it("keeps a category free for a loan line once a change into it is scheduled", async () => {
    const { input, edit } = await setup();
    const { id: categoryId } = await prisma.category.create({ data: { userId, name: "Car", kind: "expense" } });
    const { id: loanAccountId } = await prisma.account.create({
      data: { userId, name: "Car loan", type: "loan", currency: "JMD", openingBalance: 0n, currentBalance: 0n },
    });
    const loanLine = { ...input, name: "Car loan", categoryId, loanAccountId };
    await edit({ categoryId, effectivePeriod: "2026-07" });
    const refused = await createLine(req(loanLine), none);
    expect(refused.status).toBe(400);
    const message = '"Car loan" and "Groceries" would both use the category "Car".';
    expect((await refused.json()).error).toContain(message);
    // The other way round: the loan line is the one that is to move.
    await edit({ categoryId: input.categoryId, effectivePeriod: "2026-07" });
    const { budgetLine } = await (await createLine(req(loanLine), none)).json();
    const { id: boat } = await prisma.category.create({ data: { userId, name: "Boat", kind: "expense" } });
    const params = { params: Promise.resolve({ id: budgetLine.id }) };
    expect((await editLine(req({ categoryId: boat, effectivePeriod: "2026-08" }), params)).status).toBe(200);
    expect(await edit({ categoryId: boat })).toBe(400);
    // And a line can't be given a loan while it is set to move in with another one.
    const { id: fun } = await prisma.category.create({ data: { userId, name: "Fun", kind: "expense" } });
    expect((await createLine(req({ ...input, name: "Cinema", categoryId: fun }), none)).status).toBe(201);
    expect(await edit({ categoryId: fun, effectivePeriod: "2026-09" })).toBe(200);
    expect(await edit({ loanAccountId })).toBe(400);
    // Moving it now moves the changes waiting for it too, unless they set the category themselves.
    const { id: bike } = await prisma.category.create({ data: { userId, name: "Bike", kind: "expense" } });
    expect(await edit({ categoryId: bike, effectivePeriod: "2026-09" })).toBe(200);
    expect(await edit({ loanAccountId })).toBe(200);
  });

  it("survives moving the start day", async () => {
    const { id, edit } = await setup();
    await edit({ amount: 150, effectivePeriod: "2026-07" });
    await updateProfile(userId, { displayName: null, budgetStartDay: 25 });
    await edit({ name: "Food shop" });
    await on(new Date(2026, 6, 24), 25);
    expect(await line(id)).toMatchObject({ name: "Food shop", amount: 10_000n });
    await on(new Date(2026, 6, 25), 25);
    expect(await line(id)).toMatchObject({ name: "Food shop", amount: 15_000n });
  });

  it("rejects past, current and far periods, and loan or bill settings", async () => {
    const { edit } = await setup();
    for (const effectivePeriod of ["2026-05", "2026-06", "2027-07"]) {
      expect(await edit({ amount: 5, effectivePeriod })).toBe(400);
    }
    expect(await edit({ dueDate: "2027-01-01", effectivePeriod: "2026-07" })).toBe(400);
    expect(await edit({ amount: 5, effectivePeriod: "2027-06" })).toBe(200);
  });
});
