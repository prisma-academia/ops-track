-- STN-004: tenders per station day.
-- CreateEnum
CREATE TYPE "TenderMethod" AS ENUM ('CASH', 'POS', 'TRANSFER', 'CLIENT_ACCOUNT', 'VOUCHER', 'CREDIT_SALE');

-- AlterTable
ALTER TABLE "station_days" ADD COLUMN     "shortExplanation" TEXT;

-- CreateTable
CREATE TABLE "station_day_tenders" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "dayId" TEXT NOT NULL,
    "method" "TenderMethod" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "reference" TEXT,
    "evidenceUrl" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "station_day_tenders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "station_day_tenders_tenantId_idx" ON "station_day_tenders"("tenantId");

-- CreateIndex
CREATE INDEX "station_day_tenders_dayId_idx" ON "station_day_tenders"("dayId");

-- AddForeignKey
ALTER TABLE "station_day_tenders" ADD CONSTRAINT "station_day_tenders_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "station_day_tenders" ADD CONSTRAINT "station_day_tenders_dayId_fkey" FOREIGN KEY ("dayId") REFERENCES "station_days"("id") ON DELETE CASCADE ON UPDATE CASCADE;

