-- Q1/Q2 (FIN-001/FIN-002): owner credit notes and write-offs on client invoices (debt down, ledger posting, optional VAT reversal).
-- CreateEnum
CREATE TYPE "ClientInvoiceAdjustmentKind" AS ENUM ('CREDIT_NOTE', 'WRITE_OFF');

-- AlterTable
ALTER TABLE "client_invoices" ADD COLUMN     "creditedAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "writtenOffAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "writtenOffAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "client_invoice_counters" ADD COLUMN     "lastCreditNote" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "client_invoice_adjustments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "kind" "ClientInvoiceAdjustmentKind" NOT NULL,
    "number" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "vatAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "vatReversed" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "journalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_invoice_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_invoice_adjustments_tenantId_invoiceId_idx" ON "client_invoice_adjustments"("tenantId", "invoiceId");

-- CreateIndex
CREATE INDEX "client_invoice_adjustments_tenantId_createdAt_idx" ON "client_invoice_adjustments"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "client_invoice_adjustments_tenantId_number_key" ON "client_invoice_adjustments"("tenantId", "number");

-- AddForeignKey
ALTER TABLE "client_invoice_adjustments" ADD CONSTRAINT "client_invoice_adjustments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_invoice_adjustments" ADD CONSTRAINT "client_invoice_adjustments_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "client_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

