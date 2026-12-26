-- Marks a revision saved ahead of its period, until that period begins.
ALTER TABLE "BudgetLineRevision" ADD COLUMN "scheduled" BOOLEAN NOT NULL DEFAULT false;

-- The ones scheduled so far, told apart by being saved before their own period began.
UPDATE "BudgetLineRevision" r SET "scheduled" = true
FROM "User" u
WHERE u."id" = r."userId"
  AND (r."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Jamaica')::date < LEAST(
    to_date(r."effectivePeriod", 'YYYY-MM') + (u."budgetStartDay" - 1),
    (to_date(r."effectivePeriod", 'YYYY-MM') + INTERVAL '1 month - 1 day')::date
  );
