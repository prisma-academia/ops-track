-- INV-002: discharge during an open session; receipts are timed and attributed.
-- AlterTable
ALTER TABLE "waybill_dippings" ADD COLUMN     "dischargedAt" TIMESTAMP(3),
ADD COLUMN     "sessionId" TEXT;

-- CreateIndex
CREATE INDEX "waybill_dippings_tankId_dischargedAt_idx" ON "waybill_dippings"("tankId", "dischargedAt");

-- AddForeignKey
ALTER TABLE "waybill_dippings" ADD CONSTRAINT "waybill_dippings_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "dipping_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Backfill: existing discharges are timed by when they were recorded.
UPDATE "waybill_dippings" SET "dischargedAt" = "createdAt" WHERE "afterLiters" IS NOT NULL AND "dischargedAt" IS NULL;
