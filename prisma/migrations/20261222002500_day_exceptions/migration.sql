-- STN-005: station-day exceptions on tickets.
-- AlterEnum
ALTER TYPE "VarianceType" ADD VALUE 'DIP_VS_METER';

-- AlterTable
ALTER TABLE "tickets" ADD COLUMN     "sourceKey" TEXT,
ADD COLUMN     "stationDayId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "tickets_sourceKey_key" ON "tickets"("sourceKey");

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_stationDayId_fkey" FOREIGN KEY ("stationDayId") REFERENCES "station_days"("id") ON DELETE SET NULL ON UPDATE CASCADE;

