import { PrismaClient, type Prisma } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createClient() {
  const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL!,
  });
  return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

/**
 * A database transaction that holds the user's write lock: one user's ledger
 * writes run one at a time, so whatever `work` reads through `tx` still holds
 * when it writes. Other users are never blocked. The long timeout covers
 * re-mirroring years of loan payments, and waiting for one that does.
 */
export function userTransaction<T>(
  userId: string,
  work: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
      return work(tx);
    },
    { maxWait: 10_000, timeout: 60_000 }
  );
}
