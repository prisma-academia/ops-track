-- FLT-011 follow-up: photos the driver takes on the proof of delivery.
-- FLT-010 follow-up: expenses the driver records from the trip link (source, and the phone's reference so a resend records once).
-- Additive only.

-- AlterTable
ALTER TABLE "fleet_trip_cash_lines" ADD COLUMN     "clientRef" TEXT,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'STAFF';

-- AlterTable
ALTER TABLE "fleet_trip_pods" ADD COLUMN     "photos" JSONB;

-- CreateIndex
CREATE UNIQUE INDEX "fleet_trip_cash_lines_transportId_clientRef_key" ON "fleet_trip_cash_lines"("transportId", "clientRef");
