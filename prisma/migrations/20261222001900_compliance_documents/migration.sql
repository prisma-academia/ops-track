-- FLT-007: driver/truck compliance documents.
-- CreateEnum
CREATE TYPE "ComplianceDocType" AS ENUM ('DRIVER_LICENCE', 'TRUCK_INSURANCE', 'TRUCK_ROADWORTHINESS', 'TRUCK_PERMIT', 'OTHER');

-- CreateTable
CREATE TABLE "fleet_compliance_documents" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "type" "ComplianceDocType" NOT NULL,
    "truckId" TEXT,
    "driverId" TEXT,
    "number" TEXT,
    "issuedAt" DATE,
    "expiresAt" DATE NOT NULL,
    "fileUrl" TEXT,
    "notes" TEXT,
    "alertedAt" INTEGER,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fleet_compliance_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fleet_compliance_documents_tenantId_expiresAt_idx" ON "fleet_compliance_documents"("tenantId", "expiresAt");

-- CreateIndex
CREATE INDEX "fleet_compliance_documents_truckId_idx" ON "fleet_compliance_documents"("truckId");

-- CreateIndex
CREATE INDEX "fleet_compliance_documents_driverId_idx" ON "fleet_compliance_documents"("driverId");

-- AddForeignKey
ALTER TABLE "fleet_compliance_documents" ADD CONSTRAINT "fleet_compliance_documents_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_compliance_documents" ADD CONSTRAINT "fleet_compliance_documents_truckId_fkey" FOREIGN KEY ("truckId") REFERENCES "fleet_trucks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_compliance_documents" ADD CONSTRAINT "fleet_compliance_documents_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "fleet_drivers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

