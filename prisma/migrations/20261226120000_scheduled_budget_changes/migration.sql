-- Marks a revision saved ahead of its period, until that period begins.
ALTER TABLE "BudgetLineRevision" ADD COLUMN "scheduled" BOOLEAN NOT NULL DEFAULT false;

-- The ones scheduled so far, told apart by being saved before their own period began.
-- Of those already begun only a line's latest can be waiting: an older one would undo
-- the edits made since. A deleted line has nothing left to change.
WITH revision AS (
  SELECT r."id", r."budgetLineId",
    (r."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Jamaica')::date AS saved,
    LEAST(
      to_date(r."effectivePeriod", 'YYYY-MM') + (u."budgetStartDay" - 1),
      (to_date(r."effectivePeriod", 'YYYY-MM') + INTERVAL '1 month - 1 day')::date
    ) AS starts
  FROM "BudgetLineRevision" r
  JOIN "BudgetLine" l ON l."id" = r."budgetLineId"
  JOIN "User" u ON u."id" = r."userId"
)
UPDATE "BudgetLineRevision" r SET "scheduled" = true
FROM revision v
WHERE v."id" = r."id" AND v.saved < v.starts
  AND NOT EXISTS (
    SELECT 1 FROM revision later
    WHERE later."budgetLineId" = v."budgetLineId" AND later.starts > v.starts
      AND later.starts <= (now() AT TIME ZONE 'America/Jamaica')::date
  );
