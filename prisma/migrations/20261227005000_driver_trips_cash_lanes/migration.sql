-- FLT-008..011: lane demurrage terms (FLT-009), driver trip cash (FLT-010), driver links, check-ins and proofs of delivery (FLT-011). Additive only.
-- CreateEnum
CREATE TYPE "TripCashKind" AS ENUM ('ADVANCE', 'EXPENSE');

-- CreateEnum
CREATE TYPE "TripCashCategory" AS ENUM ('DIESEL', 'TOLLS', 'FEEDING', 'UNION_LEVY', 'POLICE', 'REPAIRS', 'PARKING', 'OTHER');

-- CreateEnum
CREATE TYPE "TripCashSettleMethod" AS ENUM ('CASH', 'TRANSFER', 'SALARY_DEDUCTION', 'WRITE_OFF');

-- CreateEnum
CREATE TYPE "DriverCheckInStage" AS ENUM ('AT_DEPOT', 'LOADED', 'DEPARTED', 'ARRIVED');

-- AlterTable
ALTER TABLE "lanes" ADD COLUMN     "demurrageFreeHours" DECIMAL(6,1),
ADD COLUMN     "demurrageRatePerDay" DECIMAL(18,2);

-- CreateTable
CREATE TABLE "fleet_trip_cash_lines" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "transportId" TEXT NOT NULL,
    "kind" "TripCashKind" NOT NULL,
    "category" "TripCashCategory" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "receiptRef" TEXT,
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fleet_trip_cash_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fleet_trip_cash_settlements" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "transportId" TEXT NOT NULL,
    "advanced" DECIMAL(18,2) NOT NULL,
    "spent" DECIMAL(18,2) NOT NULL,
    "balance" DECIMAL(18,2) NOT NULL,
    "missingReceipts" INTEGER NOT NULL DEFAULT 0,
    "method" "TripCashSettleMethod" NOT NULL,
    "note" TEXT,
    "settledAt" TIMESTAMP(3) NOT NULL,
    "settledById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fleet_trip_cash_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fleet_driver_trip_links" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "transportId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "sentVia" TEXT,
    "sentAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fleet_driver_trip_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fleet_driver_check_ins" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "transportId" TEXT NOT NULL,
    "linkId" TEXT,
    "stage" "DriverCheckInStage" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "accuracyM" DECIMAL(8,1),
    "source" TEXT NOT NULL DEFAULT 'PWA',
    "clientRef" TEXT NOT NULL,
    "details" JSONB,

    CONSTRAINT "fleet_driver_check_ins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fleet_trip_pods" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "transportId" TEXT NOT NULL,
    "deliveryId" TEXT,
    "receiverName" TEXT NOT NULL,
    "receiverPhone" TEXT,
    "litresReceived" DECIMAL(12,2),
    "signature" TEXT,
    "note" TEXT,
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "at" TIMESTAMP(3) NOT NULL,
    "clientRef" TEXT NOT NULL,
    "receiverCopy" TEXT,
    "receiverCopyAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fleet_trip_pods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fleet_trip_cash_lines_tenantId_idx" ON "fleet_trip_cash_lines"("tenantId");

-- CreateIndex
CREATE INDEX "fleet_trip_cash_lines_transportId_idx" ON "fleet_trip_cash_lines"("transportId");

-- CreateIndex
CREATE UNIQUE INDEX "fleet_trip_cash_settlements_transportId_key" ON "fleet_trip_cash_settlements"("transportId");

-- CreateIndex
CREATE INDEX "fleet_trip_cash_settlements_tenantId_idx" ON "fleet_trip_cash_settlements"("tenantId");

-- CreateIndex
CREATE INDEX "fleet_driver_trip_links_tenantId_idx" ON "fleet_driver_trip_links"("tenantId");

-- CreateIndex
CREATE INDEX "fleet_driver_trip_links_transportId_idx" ON "fleet_driver_trip_links"("transportId");

-- CreateIndex
CREATE INDEX "fleet_driver_check_ins_tenantId_idx" ON "fleet_driver_check_ins"("tenantId");

-- CreateIndex
CREATE INDEX "fleet_driver_check_ins_transportId_at_idx" ON "fleet_driver_check_ins"("transportId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "fleet_driver_check_ins_transportId_clientRef_key" ON "fleet_driver_check_ins"("transportId", "clientRef");

-- CreateIndex
CREATE INDEX "fleet_trip_pods_tenantId_idx" ON "fleet_trip_pods"("tenantId");

-- CreateIndex
CREATE INDEX "fleet_trip_pods_transportId_idx" ON "fleet_trip_pods"("transportId");

-- CreateIndex
CREATE UNIQUE INDEX "fleet_trip_pods_transportId_clientRef_key" ON "fleet_trip_pods"("transportId", "clientRef");

-- AddForeignKey
ALTER TABLE "fleet_trip_cash_lines" ADD CONSTRAINT "fleet_trip_cash_lines_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_trip_cash_lines" ADD CONSTRAINT "fleet_trip_cash_lines_transportId_fkey" FOREIGN KEY ("transportId") REFERENCES "fleet_transports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_trip_cash_settlements" ADD CONSTRAINT "fleet_trip_cash_settlements_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_trip_cash_settlements" ADD CONSTRAINT "fleet_trip_cash_settlements_transportId_fkey" FOREIGN KEY ("transportId") REFERENCES "fleet_transports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_driver_trip_links" ADD CONSTRAINT "fleet_driver_trip_links_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_driver_trip_links" ADD CONSTRAINT "fleet_driver_trip_links_transportId_fkey" FOREIGN KEY ("transportId") REFERENCES "fleet_transports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_driver_check_ins" ADD CONSTRAINT "fleet_driver_check_ins_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_driver_check_ins" ADD CONSTRAINT "fleet_driver_check_ins_transportId_fkey" FOREIGN KEY ("transportId") REFERENCES "fleet_transports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_driver_check_ins" ADD CONSTRAINT "fleet_driver_check_ins_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "fleet_driver_trip_links"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_trip_pods" ADD CONSTRAINT "fleet_trip_pods_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_trip_pods" ADD CONSTRAINT "fleet_trip_pods_transportId_fkey" FOREIGN KEY ("transportId") REFERENCES "fleet_transports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_trip_pods" ADD CONSTRAINT "fleet_trip_pods_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "fleet_sales"("id") ON DELETE SET NULL ON UPDATE CASCADE;

