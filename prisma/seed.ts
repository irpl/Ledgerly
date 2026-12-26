import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { createDefaultCategories } from "../src/lib/default-categories";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
const prisma = new PrismaClient({ adapter });

async function main() {
  // Admin user from env
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error("ADMIN_EMAIL and ADMIN_PASSWORD must be set");
  }
  const existing = await prisma.user.findUnique({ where: { email } });
  // The seed runs on every deploy, so it must not undo a password or email
  // changed in Settings. ADMIN_PASSWORD_RESET=1 is the way back in when locked out.
  const reset = process.env.ADMIN_PASSWORD_RESET === "1";
  // Someone else may hold ADMIN_EMAIL by then; that doesn't make them an admin.
  const admins = await prisma.user.count({ where: { role: "admin" } });
  if (existing?.role !== "admin" && !reset && admins > 0) {
    console.log("An admin already exists under another email, leaving users alone");
    return;
  }
  const admin = existing
    ? await prisma.user.update({
        where: { id: existing.id },
        data: {
          role: "admin",
          ...(reset
            ? { passwordHash: await bcrypt.hash(password, 12), sessionVersion: { increment: 1 } }
            : {}),
        },
      })
    : await prisma.user.create({
        data: { email, passwordHash: await bcrypt.hash(password, 12), role: "admin" },
      });
  console.log(`Admin user ready: ${email}${reset ? " (password reset)" : ""}`);

  // Default categories for the admin — count-guarded so reboots never
  // resurrect categories the user deliberately deleted.
  const categoryCount = await prisma.category.count({ where: { userId: admin.id } });
  if (categoryCount === 0) {
    await createDefaultCategories(prisma, admin.id);
    console.log("Default categories created for admin");
  } else {
    console.log("Categories already present, skipping");
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
