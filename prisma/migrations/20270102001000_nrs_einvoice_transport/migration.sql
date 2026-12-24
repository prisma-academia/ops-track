-- FIN-011 / Q15: real NRS e-invoicing transport. Tenant NRS business and service IDs, payment-status sync on submissions, and NRS credit notes.
-- CreateEnum
CREATE TYPE "EInvoiceNoteKind" AS ENUM ('CREDIT_NOTE', 'CANCELLATION');

-- AlterTable
ALTER TABLE "tenant_tax_profiles" ADD COLUMN     "nrsBusinessId" TEXT,
ADD COLUMN     "nrsServiceId" TEXT;

-- AlterTable
ALTER TABLE "e_invoice_submissions" ADD COLUMN     "live" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "paymentAmount" DECIMAL(18,2),
ADD COLUMN     "paymentStatus" TEXT,
ADD COLUMN     "paymentSyncError" TEXT,
ADD COLUMN     "paymentSyncedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "e_invoice_notes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "adjustmentId" TEXT,
    "kind" "EInvoiceNoteKind" NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "noteNumber" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "vatAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "provider" TEXT NOT NULL,
    "status" "EInvoiceStatus" NOT NULL DEFAULT 'PENDING',
    "irn" TEXT,
    "qrData" TEXT,
    "live" BOOLEAN NOT NULL DEFAULT false,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "nextAttemptAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "e_invoice_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "e_invoice_notes_tenantId_invoiceId_idx" ON "e_invoice_notes"("tenantId", "invoiceId");

-- CreateIndex
CREATE INDEX "e_invoice_notes_tenantId_status_nextAttemptAt_idx" ON "e_invoice_notes"("tenantId", "status", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_notes_tenantId_sourceKey_key" ON "e_invoice_notes"("tenantId", "sourceKey");

-- AddForeignKey
ALTER TABLE "e_invoice_notes" ADD CONSTRAINT "e_invoice_notes_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_notes" ADD CONSTRAINT "e_invoice_notes_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "client_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

