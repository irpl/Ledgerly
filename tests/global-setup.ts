import { execSync } from "child_process";

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://jan:jan@localhost:5432/jan_test";

export default function setup() {
  // Sync the schema into the dedicated test database. Without --accept-data-loss, which Prisma
  // refuses to AI agents: when a schema change needs it, recreate the test database instead.
  execSync("npx prisma db push", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
  });
}
