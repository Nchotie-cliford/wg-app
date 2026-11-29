-- Money moves from floating-point euros to whole cents. Values are converted
-- via numeric (exact decimal) and ROUND(... * 100), so 12.5 -> 1250, 0.285 -> 29
-- and float noise (23.240000000000002)
-- disappears. Every existing amount was already a whole number of cents.

-- Expense
ALTER TABLE "Expense" ADD COLUMN "amountCents" INTEGER;
UPDATE "Expense" SET "amountCents" = ROUND("amount"::numeric * 100)::INTEGER;
ALTER TABLE "Expense" ALTER COLUMN "amountCents" SET NOT NULL;
ALTER TABLE "Expense" DROP COLUMN "amount";

-- Who entered an expense. Older rows: best guess is the payer.
ALTER TABLE "Expense" ADD COLUMN "createdById" INTEGER;
UPDATE "Expense" SET "createdById" = "paidById";
CREATE INDEX "Expense_createdById_idx" ON "Expense"("createdById");
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "Member"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Payment
ALTER TABLE "Payment" ADD COLUMN "amountCents" INTEGER;
UPDATE "Payment" SET "amountCents" = ROUND("amount"::numeric * 100)::INTEGER;
ALTER TABLE "Payment" ALTER COLUMN "amountCents" SET NOT NULL;
ALTER TABLE "Payment" DROP COLUMN "amount";

-- Payments made before confirmations existed count as confirmed.
ALTER TABLE "Payment" ADD COLUMN "confirmedAt" TIMESTAMP(3);
UPDATE "Payment" SET "confirmedAt" = "createdAt";

-- RecurringExpense
ALTER TABLE "RecurringExpense" ADD COLUMN "amountCents" INTEGER;
UPDATE "RecurringExpense" SET "amountCents" = ROUND("amount"::numeric * 100)::INTEGER;
ALTER TABLE "RecurringExpense" ALTER COLUMN "amountCents" SET NOT NULL;
ALTER TABLE "RecurringExpense" DROP COLUMN "amount";
