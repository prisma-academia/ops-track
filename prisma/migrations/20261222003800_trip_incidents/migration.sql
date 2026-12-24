-- FLT-006: trip incidents with loss, evidence and insurance claim
-- CreateEnum
CREATE TYPE "IncidentType" AS ENUM ('BREAKDOWN', 'ACCIDENT', 'ROBBERY', 'DIVERSION', 'SPILL', 'OTHER');

-- CreateEnum
CREATE TYPE "IncidentStatus" AS ENUM ('OPEN', 'RESOLVED', 'TOTAL_LOSS');

-- CreateEnum
CREATE TYPE "InsuranceClaimStatus" AS ENUM ('NONE', 'FILED', 'SETTLED', 'REJECTED');

-- CreateTable
CREATE TABLE "fleet_trip_incidents" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "transportId" TEXT NOT NULL,
    "type" "IncidentType" NOT NULL,
    "status" "IncidentStatus" NOT NULL DEFAULT 'OPEN',
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "location" TEXT,
    "description" TEXT NOT NULL,
    "litresLost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "cost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "economicImpact" "LossEconomicImpact",
    "lossLogId" TEXT,
    "evidence" JSONB,
    "claimStatus" "InsuranceClaimStatus" NOT NULL DEFAULT 'NONE',
    "claimRef" TEXT,
    "claimAmount" DECIMAL(14,2),
    "recoveredAmount" DECIMAL(14,2),
    "reportedById" TEXT NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "resolution" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fleet_trip_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fleet_trip_incidents_lossLogId_key" ON "fleet_trip_incidents"("lossLogId");

-- CreateIndex
CREATE INDEX "fleet_trip_incidents_tenantId_idx" ON "fleet_trip_incidents"("tenantId");

-- CreateIndex
CREATE INDEX "fleet_trip_incidents_transportId_idx" ON "fleet_trip_incidents"("transportId");

-- CreateIndex
CREATE INDEX "fleet_trip_incidents_tenantId_status_idx" ON "fleet_trip_incidents"("tenantId", "status");

-- AddForeignKey
ALTER TABLE "fleet_trip_incidents" ADD CONSTRAINT "fleet_trip_incidents_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_trip_incidents" ADD CONSTRAINT "fleet_trip_incidents_transportId_fkey" FOREIGN KEY ("transportId") REFERENCES "fleet_transports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

