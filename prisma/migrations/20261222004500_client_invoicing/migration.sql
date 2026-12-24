-- FIN-001: postpaid client invoicing (lines, per-tenant numbering, L15 statuses)
-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ClientInvoiceStatus" ADD VALUE 'DRAFT';
ALTER TYPE "ClientInvoiceStatus" ADD VALUE 'ISSUED';
ALTER TYPE "ClientInvoiceStatus" ADD VALUE 'PART_PAID';
ALTER TYPE "ClientInvoiceStatus" ADD VALUE 'OVERDUE';
ALTER TYPE "ClientInvoiceStatus" ADD VALUE 'WRITTEN_OFF';

-- DropIndex
DROP INDEX "client_invoices_invoiceNumber_key";

-- DropIndex
DROP INDEX "client_invoices_tenantId_idx";

-- AlterTable
ALTER TABLE "client_invoices" ADD COLUMN     "amountPaid" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "dueAt" TIMESTAMP(3),
ADD COLUMN     "issuedAt" TIMESTAMP(3),
ADD COLUMN     "issuedById" TEXT,
ADD COLUMN     "subtotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "vatAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "client_invoice_lines" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "fuelOrderId" TEXT NOT NULL,
    "dispensedAt" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "productType" "ProductType" NOT NULL,
    "liters" DECIMAL(18,3) NOT NULL,
    "pricePerLiter" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "vatRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "vatAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,

    CONSTRAINT "client_invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_invoice_counters" (
    "tenantId" TEXT NOT NULL,
    "last" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "client_invoice_counters_pkey" PRIMARY KEY ("tenantId")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_invoice_lines_fuelOrderId_key" ON "client_invoice_lines"("fuelOrderId");

-- CreateIndex
CREATE INDEX "client_invoice_lines_tenantId_idx" ON "client_invoice_lines"("tenantId");

-- CreateIndex
CREATE INDEX "client_invoice_lines_invoiceId_idx" ON "client_invoice_lines"("invoiceId");

-- CreateIndex
CREATE INDEX "client_invoices_tenantId_status_dueAt_idx" ON "client_invoices"("tenantId", "status", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "client_invoices_tenantId_invoiceNumber_key" ON "client_invoices"("tenantId", "invoiceNumber");

-- AddForeignKey
ALTER TABLE "client_invoice_lines" ADD CONSTRAINT "client_invoice_lines_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_invoice_lines" ADD CONSTRAINT "client_invoice_lines_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "client_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_invoice_lines" ADD CONSTRAINT "client_invoice_lines_fuelOrderId_fkey" FOREIGN KEY ("fuelOrderId") REFERENCES "client_fuel_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_invoice_counters" ADD CONSTRAINT "client_invoice_counters_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Existing invoices: their total is the subtotal; they are already issued.
UPDATE "client_invoices" SET "subtotal" = "totalAmount", "issuedAt" = "createdAt";
UPDATE "client_invoices" SET "amountPaid" = "totalAmount" WHERE "status" = 'PAID';
