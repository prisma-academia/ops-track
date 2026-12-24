-- Owner decisions Q10 (bank accounts shown to clients, off by default), Q12 (driver cash settlements awaiting a second person; existing rows stay SETTLED), Q20 (disputes on approved transporter settlements). Additive only.
-- CreateEnum
CREATE TYPE "TripCashSettleStatus" AS ENUM ('PENDING_APPROVAL', 'SETTLED');

-- CreateEnum
CREATE TYPE "SettlementDisputeStatus" AS ENUM ('OPEN', 'ACCEPTED', 'REJECTED');

-- AlterTable
ALTER TABLE "fleet_trip_cash_settlements" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" TEXT,
ADD COLUMN     "status" "TripCashSettleStatus" NOT NULL DEFAULT 'SETTLED';

-- AlterTable
ALTER TABLE "bank_accounts" ADD COLUMN     "showToClients" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "fleet_settlement_disputes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "transporterId" TEXT,
    "transportId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "raisedAt" TIMESTAMP(3) NOT NULL,
    "raisedByMemberId" TEXT,
    "raisedById" TEXT,
    "status" "SettlementDisputeStatus" NOT NULL DEFAULT 'OPEN',
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decisionNote" TEXT,
    "adjustmentAmount" DECIMAL(18,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fleet_settlement_disputes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fleet_settlement_disputes_tenantId_idx" ON "fleet_settlement_disputes"("tenantId");

-- CreateIndex
CREATE INDEX "fleet_settlement_disputes_settlementId_idx" ON "fleet_settlement_disputes"("settlementId");

-- CreateIndex
CREATE INDEX "fleet_settlement_disputes_tenantId_transporterId_status_idx" ON "fleet_settlement_disputes"("tenantId", "transporterId", "status");

-- AddForeignKey
ALTER TABLE "fleet_settlement_disputes" ADD CONSTRAINT "fleet_settlement_disputes_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_settlement_disputes" ADD CONSTRAINT "fleet_settlement_disputes_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "fleet_trip_settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_settlement_disputes" ADD CONSTRAINT "fleet_settlement_disputes_transporterId_fkey" FOREIGN KEY ("transporterId") REFERENCES "fleet_transporters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

