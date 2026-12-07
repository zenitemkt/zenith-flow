ALTER TABLE "finance_entry" ADD COLUMN "contractMonths" INTEGER;
ALTER TABLE "finance_entry" ADD COLUMN "dunningDay" INTEGER;
ALTER TABLE "finance_entry" ADD COLUMN "dunningTime" TEXT;
ALTER TABLE "finance_entry" ADD COLUMN "dunningAt" TIMESTAMP(3);
ALTER TABLE "finance_entry" ADD COLUMN "dunningSentAt" TIMESTAMP(3);
CREATE INDEX "finance_entry_dunningAt_idx" ON "finance_entry"("dunningAt");
