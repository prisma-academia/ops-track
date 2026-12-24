-- FIN-002: payment allocations to client invoices
-- CreateTable
CREATE TABLE "client_invoice_payments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_invoice_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_invoice_payments_invoiceId_idx" ON "client_invoice_payments"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "client_invoice_payments_tenantId_reference_invoiceId_key" ON "client_invoice_payments"("tenantId", "reference", "invoiceId");

-- AddForeignKey
ALTER TABLE "client_invoice_payments" ADD CONSTRAINT "client_invoice_payments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_invoice_payments" ADD CONSTRAINT "client_invoice_payments_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "client_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

