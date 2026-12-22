-- STN-003: one open shift per nozzle, meter reset reason, reading photos.
-- AlterTable
ALTER TABLE "shift_logs" ADD COLUMN     "closingPhotoUrl" TEXT,
ADD COLUMN     "meterResetReason" TEXT,
ADD COLUMN     "openNozzleId" TEXT,
ADD COLUMN     "openingPhotoUrl" TEXT;

-- Backfill: mark the newest open shift per nozzle as open. Older duplicate
-- open shifts (possible before this constraint) stay as they are and can be
-- closed normally; they just don't hold the nozzle.
UPDATE "shift_logs" AS s
SET "openNozzleId" = s."nozzleId"
FROM (
  SELECT DISTINCT ON ("nozzleId") "id"
  FROM "shift_logs"
  WHERE "closingMeter" IS NULL
  ORDER BY "nozzleId", "createdAt" DESC
) AS latest
WHERE s."id" = latest."id";

-- CreateIndex
CREATE UNIQUE INDEX "shift_logs_openNozzleId_key" ON "shift_logs"("openNozzleId");

