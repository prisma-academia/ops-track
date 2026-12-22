-- PRC-001: price changes (propose / approve / schedule), the single write path for PriceControl.
-- CreateEnum
CREATE TYPE "PriceChangeStatus" AS ENUM ('PROPOSED', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PriceChangeSource" AS ENUM ('PRICE_CONTROL', 'BULK', 'SESSION_OPEN', 'DIPPING');

-- CreateTable
CREATE TABLE "price_changes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "productType" "ProductType" NOT NULL,
    "pricePerLiter" DECIMAL(10,2) NOT NULL,
    "previousPrice" DECIMAL(10,2),
    "deviationPct" DECIMAL(7,2),
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "status" "PriceChangeStatus" NOT NULL DEFAULT 'PROPOSED',
    "source" "PriceChangeSource" NOT NULL DEFAULT 'PRICE_CONTROL',
    "batchId" TEXT,
    "reason" TEXT,
    "proposedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "priceControlId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "price_changes_priceControlId_key" ON "price_changes"("priceControlId");

-- CreateIndex
CREATE INDEX "price_changes_tenantId_status_idx" ON "price_changes"("tenantId", "status");

-- CreateIndex
CREATE INDEX "price_changes_stationId_productType_idx" ON "price_changes"("stationId", "productType");

-- AddForeignKey
ALTER TABLE "price_changes" ADD CONSTRAINT "price_changes_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_changes" ADD CONSTRAINT "price_changes_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_changes" ADD CONSTRAINT "price_changes_proposedById_fkey" FOREIGN KEY ("proposedById") REFERENCES "TenantUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_changes" ADD CONSTRAINT "price_changes_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "TenantUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_changes" ADD CONSTRAINT "price_changes_priceControlId_fkey" FOREIGN KEY ("priceControlId") REFERENCES "price_controls"("id") ON DELETE SET NULL ON UPDATE CASCADE;

