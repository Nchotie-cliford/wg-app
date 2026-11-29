-- Stable per-edit timestamp, used to deduplicate "expense was edited"
-- notifications. Existing rows start from their creation time.
ALTER TABLE "Expense" ADD COLUMN "updatedAt" TIMESTAMP(3);
UPDATE "Expense" SET "updatedAt" = "createdAt";
ALTER TABLE "Expense" ALTER COLUMN "updatedAt" SET NOT NULL;
