-- EXC-001 (US-4.4): staff receivable per attendant. A shortage resolved as
-- STAFF_RECEIVABLE names who owes it and how much. Additive only.

-- AlterTable
ALTER TABLE "tickets" ADD COLUMN     "chargedAmount" DECIMAL(14,2),
ADD COLUMN     "chargedToId" TEXT;

-- CreateIndex
CREATE INDEX "tickets_tenantId_chargedToId_idx" ON "tickets"("tenantId", "chargedToId");

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_chargedToId_fkey" FOREIGN KEY ("chargedToId") REFERENCES "TenantUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;
