// Signing in, sessions and the admin check, with nothing faked but the browser:
// `cookieJar` stands in for its cookies.
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma, resetDb, createTestUser, TEST_PASSWORD } from "../helpers/db";

let cookieJar = new Map<string, string>();
const cookieHeader = () => [...cookieJar].map(([name, value]) => `${name}=${value}`).join("; ");
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "test", cookie: cookieHeader() }),
  cookies: async () => ({ set: (name: string, value: string) => cookieJar.set(name, value) }),
}));

import { handlers } from "@/lib/auth";
import { getAdminUser, getUserId } from "@/lib/current-user";
import { createApiToken } from "@/lib/api-tokens";
import { POST as changePassword } from "@/app/api/me/password/route";
import { DELETE as logOutOthers } from "@/app/api/me/sessions/route";
import { POST as resetPassword } from "@/app/api/admin/users/[id]/password/route";
import proxy from "@/proxy";

const request = (path: string, body?: BodyInit, method = body ? "POST" : "GET") =>
  new NextRequest(`http://test${path}`, { method, body, headers: { cookie: cookieHeader() } });

function keepCookies(res: Response) {
  for (const cookie of res.headers.getSetCookie()) {
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!;
    if (value) cookieJar.set(name, value);
    else cookieJar.delete(name);
  }
}

/** Sign in as a new browser would. Returns where the login form is sent next. */
async function signIn(email: string, password = TEST_PASSWORD): Promise<string> {
  cookieJar = new Map();
  const csrf = await handlers.GET(request("/api/auth/csrf"));
  keepCookies(csrf);
  const { csrfToken } = await csrf.json();
  const form = new URLSearchParams({ email, password, csrfToken });
  const res = await handlers.POST(request("/api/auth/callback/credentials", form));
  keepCookies(res);
  return res.headers.get("location")!;
}

const json = (path: string, body: object, method?: string) => request(path, JSON.stringify(body), method);
const noParams = { params: Promise.resolve({}) };

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe("signing in", () => {
  it("needs the right password, whatever the email's case", async () => {
    const user = await createTestUser({ email: "jan@example.com" });
    expect(await signIn("jan@example.com", "wrong")).toContain("error=CredentialsSignin");
    expect(await getUserId()).toBeNull();
    expect(await signIn("nobody@example.com")).toContain("error=CredentialsSignin");
    expect(await signIn(" Jan@Example.com ")).not.toContain("error");
    expect(await getUserId()).toBe(user.id);
  });

  it("stops guessing after 20 tries, and only for that email", async () => {
    await createTestUser({ email: "guessed@example.com" });
    const other = await createTestUser();
    for (let i = 0; i < 20; i++) await signIn("guessed@example.com", "wrong");
    expect(await signIn("GUESSED@example.com")).toContain("code=too_many_attempts");
    expect(await getUserId()).toBeNull();
    await signIn(other.email);
    expect(await getUserId()).toBe(other.id);
  });
});

describe("sessions", () => {
  it("end on other devices when the user logs them out", async () => {
    const user = await createTestUser();
    await signIn(user.email);
    const phone = cookieJar;
    await signIn(user.email);
    expect((await logOutOthers(request("/api/me/sessions", undefined, "DELETE"), noParams)).status).toBe(200);
    expect(await getUserId()).toBe(user.id);
    cookieJar = phone;
    expect(await getUserId()).toBeNull();
    // The revoked cookie can't renew itself, nor log the others out.
    const csrf = await handlers.GET(request("/api/auth/csrf"));
    keepCookies(csrf);
    const update = { ...(await csrf.json()), data: { rotate: true } };
    const headers = { cookie: cookieHeader(), "content-type": "application/json" };
    const body = JSON.stringify(update);
    const url = "http://test/api/auth/session";
    keepCookies(await handlers.POST(new NextRequest(url, { method: "POST", body, headers })));
    expect(await getUserId()).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).sessionVersion).toBe(1);
  });

  it("end on other devices when the password changes, which needs the current one", async () => {
    const user = await createTestUser();
    await signIn(user.email);
    const phone = cookieJar;
    await signIn(user.email);
    const change = (currentPassword: string) =>
      changePassword(json("/api/me/password", { currentPassword, newPassword: "a-new-password" }), noParams);
    expect((await change("wrong")).status).toBe(400);
    expect((await change(TEST_PASSWORD)).status).toBe(200);
    expect(await getUserId()).toBe(user.id);
    cookieJar = phone;
    expect(await getUserId()).toBeNull();
    expect(await signIn(user.email)).toContain("error=CredentialsSignin");
    await signIn(user.email, "a-new-password");
    expect(await getUserId()).toBe(user.id);
  });

  it("end with the user", async () => {
    const user = await createTestUser();
    await signIn(user.email);
    await prisma.user.delete({ where: { id: user.id } });
    expect(await getUserId()).toBeNull();
  });
});

describe("admins", () => {
  it("are whoever the database says, not the cookie", async () => {
    const user = await createTestUser({ role: "admin" });
    await signIn(user.email);
    expect(await getAdminUser()).toEqual({ id: user.id });
    await prisma.user.update({ where: { id: user.id }, data: { role: "user" } });
    expect(await getAdminUser()).toBeNull();
  });

  it("can reset a password, which logs that user out everywhere", async () => {
    const user = await createTestUser();
    const admin = await createTestUser({ role: "admin" });
    await createApiToken(user.id, { name: "phone", scope: "full" });
    await createApiToken(admin.id, { name: "laptop", scope: "full" });
    const reset = (id: string) =>
      resetPassword(json(`/api/admin/users/${id}/password`, { password: "a-new-password" }), {
        params: Promise.resolve({ id }),
      });
    await signIn(user.email);
    expect((await reset(admin.id)).status).toBe(403);
    const phone = cookieJar;
    await signIn(admin.email);
    expect((await reset(user.id)).status).toBe(200);
    expect(await prisma.apiToken.findMany()).toMatchObject([{ userId: admin.id }]);
    expect((await reset(admin.id)).status).toBe(200);
    expect(await getUserId()).toBe(admin.id);
    cookieJar = phone;
    expect(await getUserId()).toBeNull();
  });
});

describe("the proxy", () => {
  const pass = async (req: NextRequest) =>
    (await proxy(req, { params: Promise.resolve({}) })) as Response;
  const visit = async (path: string) => (await pass(request(path))).headers.get("location");

  it("sends a visitor to the login page and back", async () => {
    cookieJar = new Map();
    expect(await visit("/budget?period=2026-07")).toBe("http://test/login?callbackUrl=%2Fbudget%3Fperiod%3D2026-07");
    expect(await visit("/login")).toBeNull();
    await signIn((await createTestUser()).email);
    expect(await visit("/budget")).toBeNull();
    expect(await visit("/login")).toBe("http://test/");
  });

  it("renews the session on a page load only, so a late prefetch can't undo signing out", async () => {
    await signIn((await createTestUser()).email);
    const cookiesFor = async (mode: string) => {
      const req = request("/budget");
      req.headers.set("sec-fetch-mode", mode);
      return (await pass(req)).headers.getSetCookie().join();
    };
    expect(await cookiesFor("navigate")).toContain("authjs.session-token=");
    expect(await cookiesFor("cors")).toBe("");
  });

  it("refuses an address with a NUL character, which the database can't look up", async () => {
    expect((await pass(request("/transactions?q=a%00b"))).status).toBe(400);
  });

  it("refuses a form sent after signing out, rather than answering with the login page", async () => {
    cookieJar = new Map();
    const res = await pass(json("/api/transactions", {}));
    expect([res.status, res.headers.get("location")]).toEqual([401, null]);
    expect((await res.json()).error).toMatch(/signed out/);
    await signIn((await createTestUser()).email);
    expect((await pass(json("/api/transactions", {}))).status).toBe(200);
  });
});
