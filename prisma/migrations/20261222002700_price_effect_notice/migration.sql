-- PRC-002: track the 'take an interim reading' notice when a price takes effect.
-- AlterTable
ALTER TABLE "price_changes" ADD COLUMN     "effectNoticeAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "price_changes_status_effectNoticeAt_effectiveFrom_idx" ON "price_changes"("status", "effectNoticeAt", "effectiveFrom");

