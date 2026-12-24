-- FIN-011: tax rules (VAT/WHT), tax entries for the tax report, the tenant tax profile and NRS e-invoice submissions (additive).

-- CreateEnum
CREATE TYPE "TaxKind" AS ENUM ('VAT', 'WHT');

-- CreateEnum
CREATE TYPE "TaxAppliesTo" AS ENUM ('SALES', 'PURCHASES');

-- CreateEnum
CREATE TYPE "TaxDirection" AS ENUM ('OUTPUT', 'WHT_CREDIT', 'WHT_PAYABLE');

-- CreateEnum
CREATE TYPE "EInvoiceStatus" AS ENUM ('PENDING', 'SUBMITTED', 'FAILED');

-- CreateTable
CREATE TABLE "tenant_tax_profiles" (
    "tenantId" TEXT NOT NULL,
    "tin" TEXT,
    "vatNumber" TEXT,
    "eInvoiceEnabled" BOOLEAN NOT NULL DEFAULT false,
    "eInvoiceProvider" TEXT NOT NULL DEFAULT 'stub',
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_tax_profiles_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "tax_rules" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" "TaxKind" NOT NULL,
    "appliesTo" "TaxAppliesTo" NOT NULL,
    "itemCode" TEXT,
    "name" TEXT NOT NULL,
    "ratePercent" DECIMAL(5,2) NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tax_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_entries" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" "TaxKind" NOT NULL,
    "direction" "TaxDirection" NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "sourceLabel" TEXT,
    "partyType" TEXT,
    "partyId" TEXT,
    "partyName" TEXT,
    "itemCode" TEXT,
    "baseAmount" DECIMAL(18,2) NOT NULL,
    "ratePercent" DECIMAL(5,2),
    "taxAmount" DECIMAL(18,2) NOT NULL,
    "businessDate" DATE NOT NULL,
    "period" TEXT NOT NULL,
    "taxRuleId" TEXT,
    "journalId" TEXT,
    "voidedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tax_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "e_invoice_submissions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" "EInvoiceStatus" NOT NULL DEFAULT 'PENDING',
    "irn" TEXT,
    "qrData" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "nextAttemptAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "e_invoice_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tax_rules_tenantId_kind_appliesTo_active_idx" ON "tax_rules"("tenantId", "kind", "appliesTo", "active");

-- CreateIndex
CREATE INDEX "tax_entries_tenantId_period_idx" ON "tax_entries"("tenantId", "period");

-- CreateIndex
CREATE UNIQUE INDEX "tax_entries_tenantId_sourceType_sourceId_kind_direction_key" ON "tax_entries"("tenantId", "sourceType", "sourceId", "kind", "direction");

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_submissions_invoiceId_key" ON "e_invoice_submissions"("invoiceId");

-- CreateIndex
CREATE INDEX "e_invoice_submissions_tenantId_status_nextAttemptAt_idx" ON "e_invoice_submissions"("tenantId", "status", "nextAttemptAt");

-- AddForeignKey
ALTER TABLE "tenant_tax_profiles" ADD CONSTRAINT "tenant_tax_profiles_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_rules" ADD CONSTRAINT "tax_rules_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_entries" ADD CONSTRAINT "tax_entries_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_entries" ADD CONSTRAINT "tax_entries_taxRuleId_fkey" FOREIGN KEY ("taxRuleId") REFERENCES "tax_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_submissions" ADD CONSTRAINT "e_invoice_submissions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_submissions" ADD CONSTRAINT "e_invoice_submissions_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "client_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

