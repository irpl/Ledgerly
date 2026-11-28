-- CreateTable
CREATE TABLE "BudgetLineRevision" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "budgetLineId" TEXT NOT NULL,
    "effectivePeriod" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "frequency" "BudgetFrequency" NOT NULL,
    "paymentMethod" "PaymentMethod" NOT NULL,
    "fundingAccountId" TEXT,
    "normalizedMonthly" BIGINT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BudgetLineRevision_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "BudgetPeriodActual" ADD COLUMN     "budgetOverride" BIGINT;

-- CreateIndex
CREATE UNIQUE INDEX "BudgetLineRevision_budgetLineId_effectivePeriod_key" ON "BudgetLineRevision"("budgetLineId", "effectivePeriod");

-- CreateIndex
CREATE INDEX "BudgetLineRevision_userId_effectivePeriod_idx" ON "BudgetLineRevision"("userId", "effectivePeriod");

-- AddForeignKey
ALTER TABLE "BudgetLineRevision" ADD CONSTRAINT "BudgetLineRevision_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BudgetLineRevision" ADD CONSTRAINT "BudgetLineRevision_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BudgetLineRevision" ADD CONSTRAINT "BudgetLineRevision_fundingAccountId_fkey" FOREIGN KEY ("fundingAccountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill one initial revision per existing BudgetLine starting at the user's
-- earliest known period (earliest BudgetPeriodActual, earliest Transaction, or
-- user creation month) so existing history stays intact until the user makes
-- future edits.
INSERT INTO "BudgetLineRevision" (
    "id",
    "userId",
    "budgetLineId",
    "effectivePeriod",
    "name",
    "categoryId",
    "amount",
    "frequency",
    "paymentMethod",
    "fundingAccountId",
    "normalizedMonthly",
    "active"
)
SELECT
    'rev_' || bl."id",
    bl."userId",
    bl."id",
    COALESCE(
        LEAST(
            (
                SELECT MIN(bpa."periodLabel")
                FROM "BudgetPeriodActual" bpa
                JOIN "Category" c ON c."id" = bpa."categoryId"
                WHERE c."userId" = bl."userId"
            ),
            (
                SELECT CASE
                    WHEN MIN(t."occurredAt") IS NULL THEN NULL
                    WHEN EXTRACT(DAY FROM ((MIN(t."occurredAt") AT TIME ZONE 'UTC') AT TIME ZONE 'America/Jamaica')) <
                         LEAST(
                             u."budgetStartDay",
                             EXTRACT(DAY FROM (date_trunc('month', (MIN(t."occurredAt") AT TIME ZONE 'UTC') AT TIME ZONE 'America/Jamaica') + INTERVAL '1 month - 1 day'))
                         )
                    THEN to_char(date_trunc('month', (MIN(t."occurredAt") AT TIME ZONE 'UTC') AT TIME ZONE 'America/Jamaica') - INTERVAL '1 month', 'YYYY-MM')
                    ELSE to_char((MIN(t."occurredAt") AT TIME ZONE 'UTC') AT TIME ZONE 'America/Jamaica', 'YYYY-MM')
                END
                FROM "Transaction" t
                JOIN "Account" a ON a."id" = t."accountId"
                WHERE a."userId" = bl."userId"
            )
        ),
        CASE
            WHEN EXTRACT(DAY FROM ((u."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Jamaica')) <
                 LEAST(
                     u."budgetStartDay",
                     EXTRACT(DAY FROM (date_trunc('month', (u."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Jamaica') + INTERVAL '1 month - 1 day'))
                 )
            THEN to_char(date_trunc('month', (u."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Jamaica') - INTERVAL '1 month', 'YYYY-MM')
            ELSE to_char((u."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Jamaica', 'YYYY-MM')
        END
    ),
    bl."name",
    bl."categoryId",
    bl."amount",
    bl."frequency",
    bl."paymentMethod",
    bl."fundingAccountId",
    bl."normalizedMonthly",
    bl."active"
FROM "BudgetLine" bl
JOIN "User" u ON u."id" = bl."userId";

-- Rescue any pre-migration past BudgetPeriodActual snapshots whose budgeted
-- figure differs from the user's current active BudgetLine sum for that
-- category so untouched historical months keep their saved allocation.
UPDATE "BudgetPeriodActual" bpa
SET "budgetOverride" = bpa."budgeted"
FROM "Category" c
JOIN "User" u ON u."id" = c."userId"
WHERE bpa."categoryId" = c."id"
  AND bpa."periodLabel" < (
      CASE
          WHEN EXTRACT(DAY FROM (CURRENT_TIMESTAMP AT TIME ZONE 'America/Jamaica')) <
               LEAST(
                   u."budgetStartDay",
                   EXTRACT(DAY FROM (date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'America/Jamaica') + INTERVAL '1 month - 1 day'))
               )
          THEN to_char(date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'America/Jamaica') - INTERVAL '1 month', 'YYYY-MM')
          ELSE to_char(CURRENT_TIMESTAMP AT TIME ZONE 'America/Jamaica', 'YYYY-MM')
      END
  )
  AND bpa."budgeted" <> COALESCE(
      (
          SELECT SUM(bl."normalizedMonthly")
          FROM "BudgetLine" bl
          WHERE bl."categoryId" = bpa."categoryId"
            AND bl."userId" = c."userId"
            AND bl."active" = true
      ),
      0
  );
