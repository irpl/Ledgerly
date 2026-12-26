import { execSync } from "node:child_process";
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import bcrypt from "bcryptjs";
import { prisma, resetDb, createTestUser, TEST_PASSWORD } from "../helpers/db";

/** Run the real seed, as the container does on every boot. */
function seed(env: Record<string, string> = {}) {
  execSync("npx tsx prisma/seed.ts", {
    env: {
      ...process.env,
      ADMIN_EMAIL: "admin@example.com",
      ADMIN_PASSWORD: "from-the-environment",
      ADMIN_PASSWORD_RESET: "",
      ...env,
    },
    stdio: "pipe",
  });
}
const admin = () => prisma.user.findUniqueOrThrow({ where: { email: "admin@example.com" } });

describe("seed", () => {
  beforeEach(resetDb);
  afterAll(() => prisma.$disconnect());

  it("creates the admin on a new database", async () => {
    seed();
    const user = await admin();
    expect(user.role).toBe("admin");
    expect(await bcrypt.compare("from-the-environment", user.passwordHash)).toBe(true);
    expect(await prisma.category.count({ where: { userId: user.id } })).toBeGreaterThan(0);
  });

  it("leaves a changed password alone unless asked to reset it", async () => {
    await createTestUser({ email: "admin@example.com", role: "admin" });
    seed();
    expect(await bcrypt.compare(TEST_PASSWORD, (await admin()).passwordHash)).toBe(true);
    seed({ ADMIN_PASSWORD_RESET: "1", ADMIN_EMAIL: "Admin@Example.com" });
    const user = await admin();
    expect(await bcrypt.compare("from-the-environment", user.passwordHash)).toBe(true);
    expect(user.sessionVersion).toBe(1);
  });

  it("doesn't add a second admin when the first changed their email", async () => {
    await createTestUser({ email: "renamed@example.com", role: "admin" });
    seed();
    expect(await prisma.user.count()).toBe(1);
    // Whoever takes the freed address stays an ordinary user.
    await createTestUser({ email: "admin@example.com" });
    seed();
    expect((await admin()).role).toBe("user");
  });
});
