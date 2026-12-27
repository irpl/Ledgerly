// The web API's route handlers, called the way Next.js calls them. Only the
// session is faked; everything below it is real.
/// <reference types="vite/client" />
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma, resetDb, createTestUser } from "../helpers/db";
import { localISO } from "@/lib/dates";

const session = vi.hoisted(() => ({ id: null as string | null, admin: false }));
vi.mock("@/lib/current-user", () => ({
  getUserId: async () => session.id,
  getAdminUser: async () => (session.admin && session.id ? { id: session.id } : null),
}));
vi.mock("@/lib/auth", () => ({ ROTATE_SESSIONS: {}, unstable_update: vi.fn(), handlers: {} }));

type Handler = (req: NextRequest, ctx: { params?: Promise<object> }) => Promise<Response>;
const files = import.meta.glob<Record<string, Handler>>("../../src/app/api/**/route.ts");
/** "/api/accounts/[id]" → its loader. */
const routes = new Map(
  Object.entries(files).map(([file, load]) => [file.slice("../../src/app".length, -"/route.ts".length), load])
);

/** Call a route; `id` fills its dynamic segment. Without one, Next passes no params. */
async function api(method: string, path: string, body?: unknown, id?: string, headers = {}) {
  const [route, query = ""] = path.split("?");
  const handler = (await routes.get(route)!())[method];
  const isForm = body instanceof FormData;
  const req = new NextRequest(`http://test${route}?${query}`, {
    method,
    headers,
    body: body === undefined || method === "GET" ? undefined : isForm ? body : JSON.stringify(body),
  });
  const key = /\[(.+)\]/.exec(route)?.[1];
  const res = await handler(req, { params: key ? Promise.resolve({ [key]: id }) : undefined });
  const text = await res.text();
  const isJson = res.headers.get("content-type")?.includes("json");
  return { status: res.status, body: isJson ? JSON.parse(text) : text };
}

async function signIn() {
  session.id = (await createTestUser()).id;
  session.admin = false;
  return session.id;
}

beforeEach(async () => {
  await resetDb();
  session.id = null;
  session.admin = false;
});
afterAll(() => prisma.$disconnect());

describe("every route", () => {
  const guarded = [...routes].filter(([path]) => !/\/(auth|mcp|inbound-email)/.test(path));

  it("refuses a visitor who isn't signed in, and a user on an admin route", async () => {
    expect(guarded.length).toBeGreaterThan(20);
    for (const [path, load] of guarded) {
      for (const method of Object.keys(await load())) {
        session.id = null;
        const status = path.includes("/admin/") ? 403 : 401;
        expect((await api(method, path, {}, "x")).status, `${method} ${path}`).toBe(status);
        if (status === 401) continue;
        await signIn();
        expect((await api(method, path, {}, "x")).status, `${method} ${path}`).toBe(403);
      }
    }
  });

  it("answers bad JSON with a 400, not a crash", async () => {
    await signIn();
    for (const [path, load] of guarded) {
      if (path.includes("[") || path.includes("/admin/") || !("POST" in (await load()))) continue;
      expect((await api("POST", path)).status, path).toBe(400);
    }
  });
});

describe("a user's data", () => {
  async function makeEverything() {
    const account = async (name: string, extra = {}) =>
      (await api("POST", "/api/accounts", { name, type: "checking", currency: "JMD", openingBalance: 100, ...extra }))
        .body.account.id as string;
    const accountId = await account("NCB");
    const savings = await account("Savings");
    const category = await api("POST", "/api/categories", { name: "Food", kind: "expense" });
    const categoryId = category.body.category.id as string;
    const occurredAt = "2026-07-15T12:00:00-05:00";
    const transaction = await api("POST", "/api/transactions", {
      accountId, categoryId, amount: 12.5, direction: "out", occurredAt, vendorName: "Hi-Lo",
    });
    const transfer = await api("POST", "/api/transfers", {
      fromAccountId: accountId, toAccountId: savings, amount: 10, occurredAt,
    });
    const line = await api("POST", "/api/budget-lines", {
      name: "Groceries", categoryId, amount: 50, frequency: "monthly", paymentMethod: "cash",
      fundingAccountId: accountId, dueDate: "2026-07-20",
    });
    const income = await api("POST", "/api/income-plan", { label: "Salary", monthlyAmount: 1000 });
    const rule = await api("POST", "/api/parser-rules", {
      name: "NCB", senderMatch: "ncb.com", bodyPattern: "(?<amount>[0-9.]+)", accountId, defaultDirection: "outflow",
    });
    const address = await api("POST", "/api/me/forward-addresses", { address: `${session.id}@Example.com` });
    const token = await api("POST", "/api/me/tokens", { name: "laptop" });
    for (const made of [category, transaction, transfer, line, income, rule, address, token]) {
      expect(made.status, JSON.stringify(made.body)).toBe(201);
    }
    const email = await prisma.rawEmail.create({
      data: { userId: session.id, fromAddress: "a@ncb.com", subject: "s", body: "b", receivedAt: new Date() },
    });
    return {
      accountId,
      categoryId,
      ids: {
        "/api/accounts/[id]": accountId,
        "/api/categories/[id]": categoryId,
        "/api/transactions/[id]": transaction.body.transaction.id,
        "/api/transactions/[id]/confirm": transaction.body.transaction.id,
        "/api/transfers/[groupId]": transfer.body.transfer.transferGroupId,
        "/api/budget-lines/[id]": line.body.budgetLine.id,
        "/api/budget-lines/[id]/paid": line.body.budgetLine.id,
        "/api/budget-lines/[id]/scheduled": line.body.budgetLine.id,
        "/api/income-plan/[id]": income.body.incomePlan.id,
        "/api/parser-rules/[id]": rule.body.rule.id,
        "/api/me/forward-addresses/[id]": address.body.forwardAddress.id,
        "/api/me/tokens/[id]": token.body.id,
        "/api/raw-emails/[id]": email.id,
        "/api/raw-emails/[id]/reparse": email.id,
      } as Record<string, string>,
    };
  }

  it("can be made, exported and removed through the API", async () => {
    await signIn();
    const { ids, accountId } = await makeEverything();
    expect((await prisma.account.findUniqueOrThrow({ where: { id: accountId } })).currentBalance).toBe(7_750n);
    const csv = await api("GET", "/api/export?entity=transactions");
    expect(csv.body).toContain("Hi-Lo");
    expect(csv.body).toContain(`,${localISO("2026-07-15T17:00:00Z")},NCB,JMD,-12.50,Food,`);
    const lines = await api("GET", "/api/export?entity=budget-lines");
    expect(lines.body).toContain(",50.00,true,2026-07-20,");
    expect((await api("GET", "/api/export?entity=toString")).status).toBe(400);
    const { GET } = await routes.get("/api/export")!();
    const file = await GET(new NextRequest("http://test/api/export?entity=accounts"), {});
    expect(new Uint8Array(await file.arrayBuffer()).slice(0, 3)).toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));
    const headers = { "sec-fetch-site": "same-site" };
    const crossSite = await api("POST", "/api/accounts", {}, undefined, headers);
    expect(crossSite.status).toBe(403);
    for (const path of ["/api/budget-lines/[id]", "/api/transactions/[id]", "/api/income-plan/[id]"]) {
      expect((await api("DELETE", path, undefined, ids[path])).body).toMatchObject({ ok: true });
    }
  });

  it("exports every budget period as it stands now, opened on the Budget page or not", async () => {
    await signIn();
    const { accountId, categoryId } = await makeEverything();
    const spend = (day: string, amount: number) =>
      api("POST", "/api/transactions", {
        accountId, categoryId, amount, direction: "out", occurredAt: `${day}T12:00:00Z`,
      });
    const march = async () =>
      (await api("GET", "/api/export?entity=budget-actuals")).body
        .split("\r\n")
        .filter((row: string) => row.startsWith("2026-03"));
    await spend("2026-03-10", 10);
    expect(await march()).toEqual(["2026-03,Food,0.00,10.00"]);
    await spend("2026-03-11", 5);
    expect(await march()).toEqual(["2026-03,Food,0.00,15.00"]);
  });

  it("discards a transaction in Review only while it is pending", async () => {
    await signIn();
    const id = (await makeEverything()).ids["/api/transactions/[id]"];
    const discard = () => api("DELETE", "/api/transactions/[id]?pending", undefined, id);
    const refused = await discard();
    expect([refused.status, refused.body.error]).toEqual([409, "That transaction is already confirmed."]);
    await prisma.transaction.update({ where: { id }, data: { status: "pending_review" } });
    expect((await discard()).status).toBe(200);
    expect(await prisma.transaction.count({ where: { id } })).toBe(0);
  });

  it("can't be seen, changed or used by another user", async () => {
    const owner = await signIn();
    const { ids, accountId, categoryId } = await makeEverything();
    const covered = [...routes.keys()].filter((path) => path.includes("[") && !/auth|admin/.test(path));
    expect(Object.keys(ids).sort()).toEqual(covered.sort());
    const count = () =>
      Promise.all([
        prisma.transaction.count(),
        prisma.account.count({ where: { archived: false } }),
        prisma.category.count(),
        prisma.budgetLine.count(),
        prisma.apiToken.count(),
        prisma.parserRule.count(),
        prisma.rawEmail.count(),
      ]);

    await signIn();
    const before = await count();
    const mine = await api("POST", "/api/accounts", { name: "Mine", type: "checking", currency: "JMD", openingBalance: 0 });
    before[1]++;
    const occurredAt = "2026-07-15T12:00:00Z";
    const valid: Record<string, unknown> = {
      "/api/transactions/[id]": { accountId: mine.body.account.id, amount: 1, direction: "in", occurredAt },
      "/api/transfers/[groupId]": {
        fromAccountId: accountId, toAccountId: mine.body.account.id, amount: 1, occurredAt,
      },
      "/api/budget-lines/[id]/paid": { dueDate: "2026-07-20" },
      "/api/budget-lines/[id]/scheduled": { period: "2026-09" },
      "/api/raw-emails/[id]": { parseStatus: "ignored" },
    };
    for (const [path, id] of Object.entries(ids)) {
      for (const method of Object.keys(await routes.get(path)!())) {
        const { status } = await api(method, path, valid[path] ?? {}, id);
        expect(status, `${method} ${path}`).toBe(404);
      }
    }
    const accounts = (await api("GET", "/api/export?entity=accounts")).body;
    expect(accounts).toContain("Mine");
    expect(accounts).not.toContain("NCB");
    // Another user's ids inside a body of one's own.
    const own = { accountId: mine.body.account.id, amount: 1, direction: "out", occurredAt };
    expect(await api("POST", "/api/transactions", { ...own, accountId })).toMatchObject({
      status: 404,
      body: { error: "This account no longer exists. Reload the page." },
    });
    expect((await api("POST", "/api/transactions", { ...own, categoryId })).status).toBe(404);
    expect((await api("POST", "/api/transactions", { ...own, categoryId: "" })).status).toBe(404);
    expect((await api("POST", "/api/categories", { name: "x", kind: "expense", parentId: categoryId })).status).toBe(400);
    const line = {
      name: "x", categoryId: null as unknown, amount: 1, frequency: "monthly", paymentMethod: "cash",
      fundingAccountId: own.accountId,
    };
    expect((await api("POST", "/api/budget-lines", { ...line, categoryId })).status).toBe(404);
    line.categoryId = (await prisma.category.create({ data: { userId: session.id!, name: "x", kind: "expense" } })).id;
    before[2]++;
    const loan = await prisma.account.create({
      data: { userId: owner, name: "Car", type: "loan", currency: "JMD", openingBalance: 0, currentBalance: 0 },
    });
    before[1]++;
    expect((await api("POST", "/api/budget-lines", { ...line, loanAccountId: loan.id })).status).toBe(400);
    expect((await api("POST", "/api/budget-lines", { ...line, fundingAccountId: accountId })).status).toBe(404);
    // Forwarded mail goes to whoever registered its sender.
    const { email } = await prisma.user.findUniqueOrThrow({ where: { id: owner } });
    expect((await api("POST", "/api/me/forward-addresses", { address: email })).status).toBe(409);
    expect(await count()).toEqual(before);
  });

  it("ignores fields a client has no business setting", async () => {
    const userId = await signIn();
    const other = (await createTestUser()).id;
    const extra = { userId: other, id: "chosen", role: "admin", currentBalance: 9e9, sessionVersion: 5 };
    const { body } = await api("POST", "/api/accounts", {
      name: "NCB", type: "checking", currency: "JMD", openingBalance: 1, ...extra,
    });
    const account = await prisma.account.findUniqueOrThrow({ where: { id: body.account.id } });
    expect(account).toMatchObject({ userId, currentBalance: 100n });
    await api("PATCH", "/api/me", { displayName: "Jan", ...extra });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({
      displayName: "Jan",
      role: "user",
      sessionVersion: 0,
    });
  });
});

describe("inbound email webhooks", () => {
  const SECRET = process.env.INBOUND_EMAIL_SECRET!;
  const generic = (body: unknown, secret = SECRET) =>
    api("POST", "/api/inbound-email", body, undefined, { "x-inbound-email-secret": secret });
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
  };
  const sendgrid = (fields: Record<string, string>, key = SECRET) =>
    api("POST", `/api/inbound-email/sendgrid?key=${key}`, form(fields));
  const postmark = (body: unknown, key = SECRET) =>
    api("POST", `/api/inbound-email/postmark?key=${key}`, body);
  const saved = () => prisma.rawEmail.findFirstOrThrow({ orderBy: { createdAt: "desc" } });

  it("need the shared secret", async () => {
    expect((await generic({ from: "x@y.com" }, "wrong")).status).toBe(401);
    expect((await sendgrid({ from: "x@y.com" }, "wrong")).status).toBe(401);
    expect((await postmark({ From: "x@y.com" }, "wrong")).status).toBe(401);
  });

  it("refuse a message without a sender", async () => {
    expect((await generic({ subject: "s" })).status).toBe(400);
    expect((await sendgrid({ subject: "s" })).status).toBe(400);
    expect((await postmark({ Subject: "s" })).status).toBe(400);
  });

  it("route each provider's format to the user whose key is in the address", async () => {
    const { id: userId, inboundKey } = await createTestUser();
    const to = `${inboundKey}@in.example.com`;
    const raw = [
      "From: Bank Alerts <alerts@mybank.com>",
      "Subject: raw mime",
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "Debited JMD 1,000.00 at TEST=20SHOP",
    ].join("\r\n");
    expect(await generic({ raw, to })).toMatchObject({ status: 201, body: { outcome: { status: "unparsed" } } });
    expect(await saved()).toMatchObject({
      userId,
      fromAddress: "alerts@mybank.com",
      subject: "raw mime",
      body: "Debited JMD 1,000.00 at TEST SHOP",
    });
    const envelope = JSON.stringify({ to: [to], from: "x@y.com" });
    expect((await sendgrid({ from: "x@y.com", to: "me@mail.com", text: "sg", envelope })).status).toBe(201);
    expect(await saved()).toMatchObject({ userId, body: "sg" });
    const mail = { From: "x@y.com", To: "me@mail.com", OriginalRecipient: to, HtmlBody: "<p>pm</p>" };
    expect((await postmark({ ...mail, Date: "Thu, 02 Jul 2026 10:00:00 -0500" })).status).toBe(201);
    expect(await saved()).toMatchObject({ userId, body: "pm", receivedAt: new Date("2026-07-02T15:00:00Z") });
    // The delivery address may say nothing about whose email it is; the To: header can.
    const relay = JSON.stringify({ to: ["relay@in.example.com"], from: "x@y.com" });
    expect((await sendgrid({ from: "x@y.com", to, text: "sg", envelope: relay })).status).toBe(201);
    expect(await saved()).toMatchObject({ userId });
    expect((await postmark({ ...mail, To: to, OriginalRecipient: "relay@in.example.com" })).status).toBe(201);
    expect(await saved()).toMatchObject({ userId });
  });

  it("keep an email sent to a long list, and find the key in it", async () => {
    const { id: userId, inboundKey } = await createTestUser();
    const others = Array.from({ length: 40 }, (_, i) => `"Doe, Jane" <recipient.number.${i}@example.com>`);
    const to = [...others, `${inboundKey}@in.example.com`].join(", ");
    const long = { subject: "s".repeat(2000), text: "sg" };
    expect((await sendgrid({ from: "x@y.com", to, ...long })).status).toBe(201);
    expect(await saved()).toMatchObject({ userId, subject: "s".repeat(1000) });
    expect((await postmark({ From: "x@y.com", To: to, TextBody: "pm" })).status).toBe(201);
    expect(await saved()).toMatchObject({ userId, body: "pm" });
    expect((await generic({ from: "x@y.com", to: others.join(", ").repeat(5), text: "g" })).status).toBe(201);
    expect(await saved()).toMatchObject({ userId: null, body: "g" });
  });

  it("keep an email with a NUL character in it", async () => {
    expect((await generic({ from: "x@y.com", to: "n\0@y.com", subject: "a\0b", text: "c\0d" })).status).toBe(201);
    expect(await saved()).toMatchObject({ subject: "ab", body: "cd" });
  });

  it("stop a pattern that would run for ever", async () => {
    const { id: userId, inboundKey } = await createTestUser();
    const account = await prisma.account.create({
      data: { userId, name: "NCB", type: "checking", currency: "JMD", openingBalance: 0, currentBalance: 0 },
    });
    await prisma.parserRule.create({
      data: {
        userId, accountId: account.id, name: "slow", senderMatch: "x@y.com", defaultDirection: "outflow",
        bodyPattern: "(?<amount>(\\d+,?)+)\\.\\d\\d JMD",
      },
    });
    const started = Date.now();
    const { body } = await generic({ from: "x@y.com", to: `${inboundKey}@in.example.com`, text: "1".repeat(60) });
    expect(body.outcome).toMatchObject({ status: "failed", reason: expect.stringContaining("too long") });
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  // Last: it uses up this process's allowance.
  it("take a batch of alerts, but not an endless stream", async () => {
    const statuses = [];
    for (let i = 0; i < 301; i++) statuses.push((await generic({})).status);
    expect(statuses[40]).toBe(400);
    expect(statuses[300]).toBe(429);
  });
});
