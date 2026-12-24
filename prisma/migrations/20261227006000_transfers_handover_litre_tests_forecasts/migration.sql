-- INV-003 stock transfers, STN-009 shift handovers, STN-011 litre tests, INV-004 tank forecasts (additive)
-- CreateEnum
CREATE TYPE "StockTransferStatus" AS ENUM ('IN_TRANSIT', 'RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ShiftHandoverStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DISPUTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LitreTestKind" AS ENUM ('LITRE_TEST', 'CALIBRATION');

-- CreateTable
CREATE TABLE "stock_transfers" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "productType" "ProductType" NOT NULL,
    "status" "StockTransferStatus" NOT NULL DEFAULT 'IN_TRANSIT',
    "fromStationId" TEXT NOT NULL,
    "fromTankId" TEXT NOT NULL,
    "toStationId" TEXT NOT NULL,
    "toTankId" TEXT,
    "litresSent" DECIMAL(12,2) NOT NULL,
    "litresReceived" DECIMAL(12,2),
    "varianceLitres" DECIMAL(12,2),
    "tolerancePct" DECIMAL(5,2),
    "withinTolerance" BOOLEAN,
    "reference" TEXT,
    "note" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "sentById" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3),
    "receivedById" TEXT,
    "receiveNote" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelReason" TEXT,
    "ticketId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shift_handovers" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "status" "ShiftHandoverStatus" NOT NULL DEFAULT 'PENDING',
    "fromUserId" TEXT NOT NULL,
    "toUserId" TEXT NOT NULL,
    "cashExpected" DECIMAL(18,2) NOT NULL,
    "cashCounted" DECIMAL(18,2) NOT NULL,
    "difference" DECIMAL(18,2) NOT NULL,
    "tolerance" DECIMAL(18,2) NOT NULL,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "openIssues" JSONB NOT NULL DEFAULT '[]',
    "note" TEXT,
    "handedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receiverCount" DECIMAL(18,2),
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "ticketId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shift_handovers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "litre_tests" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "nozzleId" TEXT NOT NULL,
    "kind" "LitreTestKind" NOT NULL DEFAULT 'LITRE_TEST',
    "testedAt" TIMESTAMP(3) NOT NULL,
    "pumpLitres" DECIMAL(10,3) NOT NULL,
    "measuredLitres" DECIMAL(10,3) NOT NULL,
    "deviationPct" DECIMAL(7,3) NOT NULL,
    "tolerancePct" DECIMAL(5,2) NOT NULL,
    "withinTolerance" BOOLEAN NOT NULL,
    "testedBy" TEXT,
    "certificateNumber" TEXT,
    "certificateUrl" TEXT,
    "nextDueAt" DATE,
    "alertedAt" INTEGER,
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "ticketId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "litre_tests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tank_forecasts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "tankId" TEXT NOT NULL,
    "productType" "ProductType" NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL,
    "sampleDays" INTEGER NOT NULL,
    "avgDailyLitres" DECIMAL(12,2) NOT NULL,
    "weekdayFactors" JSONB NOT NULL,
    "currentLiters" DECIMAL(12,2) NOT NULL,
    "capacity" DECIMAL(12,2) NOT NULL,
    "daysOfCover" DECIMAL(8,2),
    "runOutAt" DATE,
    "reorderLitres" DECIMAL(12,2),
    "orderBy" DATE,
    "urgency" TEXT NOT NULL,
    "basis" TEXT NOT NULL,

    CONSTRAINT "tank_forecasts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_transfers_tenantId_status_idx" ON "stock_transfers"("tenantId", "status");

-- CreateIndex
CREATE INDEX "stock_transfers_fromTankId_sentAt_idx" ON "stock_transfers"("fromTankId", "sentAt");

-- CreateIndex
CREATE INDEX "stock_transfers_toTankId_receivedAt_idx" ON "stock_transfers"("toTankId", "receivedAt");

-- CreateIndex
CREATE INDEX "stock_transfers_tenantId_toStationId_status_idx" ON "stock_transfers"("tenantId", "toStationId", "status");

-- CreateIndex
CREATE INDEX "shift_handovers_tenantId_stationId_handedAt_idx" ON "shift_handovers"("tenantId", "stationId", "handedAt");

-- CreateIndex
CREATE INDEX "shift_handovers_tenantId_toUserId_status_idx" ON "shift_handovers"("tenantId", "toUserId", "status");

-- CreateIndex
CREATE INDEX "litre_tests_tenantId_stationId_testedAt_idx" ON "litre_tests"("tenantId", "stationId", "testedAt");

-- CreateIndex
CREATE INDEX "litre_tests_nozzleId_testedAt_idx" ON "litre_tests"("nozzleId", "testedAt");

-- CreateIndex
CREATE INDEX "litre_tests_tenantId_nextDueAt_idx" ON "litre_tests"("tenantId", "nextDueAt");

-- CreateIndex
CREATE UNIQUE INDEX "tank_forecasts_tankId_key" ON "tank_forecasts"("tankId");

-- CreateIndex
CREATE INDEX "tank_forecasts_tenantId_stationId_idx" ON "tank_forecasts"("tenantId", "stationId");

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_fromStationId_fkey" FOREIGN KEY ("fromStationId") REFERENCES "stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_fromTankId_fkey" FOREIGN KEY ("fromTankId") REFERENCES "tanks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_toStationId_fkey" FOREIGN KEY ("toStationId") REFERENCES "stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_toTankId_fkey" FOREIGN KEY ("toTankId") REFERENCES "tanks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_handovers" ADD CONSTRAINT "shift_handovers_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_handovers" ADD CONSTRAINT "shift_handovers_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "litre_tests" ADD CONSTRAINT "litre_tests_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "litre_tests" ADD CONSTRAINT "litre_tests_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "litre_tests" ADD CONSTRAINT "litre_tests_nozzleId_fkey" FOREIGN KEY ("nozzleId") REFERENCES "nozzles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tank_forecasts" ADD CONSTRAINT "tank_forecasts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tank_forecasts" ADD CONSTRAINT "tank_forecasts_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tank_forecasts" ADD CONSTRAINT "tank_forecasts_tankId_fkey" FOREIGN KEY ("tankId") REFERENCES "tanks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

