-- FLT-005: trip settlements (gross, itemised deductions, net)
-- CreateEnum
CREATE TYPE "SettlementStatus" AS ENUM ('COMPUTED', 'APPROVED', 'DISPUTED');

-- CreateTable
CREATE TABLE "fleet_trip_settlements" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "transportId" TEXT NOT NULL,
    "transporterId" TEXT,
    "status" "SettlementStatus" NOT NULL DEFAULT 'COMPUTED',
    "feeGross" DECIMAL(14,2) NOT NULL,
    "deductionsTotal" DECIMAL(14,2) NOT NULL,
    "feeNet" DECIMAL(14,2) NOT NULL,
    "lines" JSONB NOT NULL,
    "settingsSnapshot" JSONB NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL,
    "computedById" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "disputeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fleet_trip_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fleet_trip_settlements_transportId_key" ON "fleet_trip_settlements"("transportId");

-- CreateIndex
CREATE INDEX "fleet_trip_settlements_tenantId_idx" ON "fleet_trip_settlements"("tenantId");

-- CreateIndex
CREATE INDEX "fleet_trip_settlements_tenantId_transporterId_status_idx" ON "fleet_trip_settlements"("tenantId", "transporterId", "status");

-- AddForeignKey
ALTER TABLE "fleet_trip_settlements" ADD CONSTRAINT "fleet_trip_settlements_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_trip_settlements" ADD CONSTRAINT "fleet_trip_settlements_transportId_fkey" FOREIGN KEY ("transportId") REFERENCES "fleet_transports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_trip_settlements" ADD CONSTRAINT "fleet_trip_settlements_transporterId_fkey" FOREIGN KEY ("transporterId") REFERENCES "fleet_transporters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

