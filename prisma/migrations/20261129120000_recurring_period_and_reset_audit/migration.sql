-- RecurringExpense: the month ("YYYY-MM", Europe/Berlin) each bill was last
-- generated for, claimed atomically by the cron. Additive and nullable.
ALTER TABLE "RecurringExpense" ADD COLUMN "lastGeneratedPeriod" TEXT;

-- Backfill from the bills already generated, so the first cron run after this
-- deploy does not regenerate a month whose expense was deleted earlier.
UPDATE "RecurringExpense" r
SET "lastGeneratedPeriod" = (
  SELECT to_char(MAX(e."date") AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Berlin', 'YYYY-MM')
  FROM "Expense" e
  WHERE e."recurringId" = r."id"
);

-- Member: who approved the last flatmate PIN reset, and when (audit trail).
ALTER TABLE "Member" ADD COLUMN "pinResetById" INTEGER;
ALTER TABLE "Member" ADD COLUMN "pinResetAt" TIMESTAMP(3);
