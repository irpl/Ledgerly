import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // Not env(): that throws when unset, and `prisma generate` in the image build
    // needs no database.
    url: process.env.DATABASE_URL,
    // Needed for `prisma dev` local server (PGlite cannot CREATE DATABASE).
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
