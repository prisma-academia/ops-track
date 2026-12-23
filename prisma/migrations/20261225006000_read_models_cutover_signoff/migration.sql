-- DM-008: order P&L snapshot, party ageing and AI facts read models; DM-009: cut-over report sign-offs. Additive only.
-- CreateEnum
CREATE TYPE "AgeingSide" AS ENUM ('RECEIVABLE', 'PAYABLE');

-- CreateEnum
CREATE TYPE "CutoverSignOffKind" AS ENUM ('TRANSPORTER_FEE_VARIANCE');

-- CreateTable
CREATE TABLE "order_pnl_snapshot" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderCreatedAt" TIMESTAMP(3) NOT NULL,
    "productType" TEXT NOT NULL,
    "litresOrdered" DECIMAL(18,3) NOT NULL,
    "litresSold" DECIMAL(18,3) NOT NULL,
    "totalCost" DECIMAL(18,2) NOT NULL,
    "revenue" DECIMAL(18,2) NOT NULL,
    "pnl" DECIMAL(18,2) NOT NULL,
    "debtRemaining" DECIMAL(18,2) NOT NULL,
    "optionsKey" TEXT NOT NULL,
    "summary" JSONB NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_pnl_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "party_ageing" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "side" "AgeingSide" NOT NULL,
    "partyType" TEXT NOT NULL,
    "partyId" TEXT NOT NULL,
    "partyName" TEXT NOT NULL,
    "current" DECIMAL(18,2) NOT NULL,
    "days1to30" DECIMAL(18,2) NOT NULL,
    "days31to60" DECIMAL(18,2) NOT NULL,
    "days61to90" DECIMAL(18,2) NOT NULL,
    "over90" DECIMAL(18,2) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "oldestDays" INTEGER NOT NULL DEFAULT 0,
    "asOf" DATE NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "party_ageing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_facts_daily" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "businessDate" DATE NOT NULL,
    "facts" JSONB NOT NULL,
    "hasActivity" BOOLEAN NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_facts_daily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_cutover_signoffs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" "CutoverSignOffKind" NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "summary" JSONB NOT NULL,
    "note" TEXT,
    "signedById" TEXT NOT NULL,
    "signedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_cutover_signoffs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "order_pnl_snapshot_orderId_key" ON "order_pnl_snapshot"("orderId");

-- CreateIndex
CREATE INDEX "order_pnl_snapshot_tenantId_orderCreatedAt_idx" ON "order_pnl_snapshot"("tenantId", "orderCreatedAt");

-- CreateIndex
CREATE INDEX "party_ageing_tenantId_side_total_idx" ON "party_ageing"("tenantId", "side", "total");

-- CreateIndex
CREATE UNIQUE INDEX "party_ageing_tenantId_side_partyType_partyId_key" ON "party_ageing"("tenantId", "side", "partyType", "partyId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_facts_daily_tenantId_businessDate_key" ON "ai_facts_daily"("tenantId", "businessDate");

-- CreateIndex
CREATE INDEX "ledger_cutover_signoffs_tenantId_kind_signedAt_idx" ON "ledger_cutover_signoffs"("tenantId", "kind", "signedAt");

-- AddForeignKey
ALTER TABLE "order_pnl_snapshot" ADD CONSTRAINT "order_pnl_snapshot_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_pnl_snapshot" ADD CONSTRAINT "order_pnl_snapshot_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "fleet_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_ageing" ADD CONSTRAINT "party_ageing_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_facts_daily" ADD CONSTRAINT "ai_facts_daily_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_cutover_signoffs" ADD CONSTRAINT "ledger_cutover_signoffs_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

