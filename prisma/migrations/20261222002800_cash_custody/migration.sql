-- STN-008: cash custody (safe drops, lodgements).
-- CreateEnum
CREATE TYPE "CashMovementType" AS ENUM ('SAFE_DROP', 'LODGEMENT');

-- CreateEnum
CREATE TYPE "CashMovementStatus" AS ENUM ('RECORDED', 'CONFIRMED', 'DISPUTED', 'VOIDED');

-- CreateTable
CREATE TABLE "cash_movements" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "type" "CashMovementType" NOT NULL,
    "status" "CashMovementStatus" NOT NULL DEFAULT 'RECORDED',
    "amount" DECIMAL(14,2) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "bankAccountId" TEXT,
    "reference" TEXT,
    "slipUrl" TEXT,
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_movements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cash_movements_tenantId_stationId_occurredAt_idx" ON "cash_movements"("tenantId", "stationId", "occurredAt");

-- CreateIndex
CREATE INDEX "cash_movements_type_status_occurredAt_idx" ON "cash_movements"("type", "status", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "cash_movements_tenantId_bankAccountId_reference_key" ON "cash_movements"("tenantId", "bankAccountId", "reference");

-- AddForeignKey
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "bank_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "TenantUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "TenantUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

