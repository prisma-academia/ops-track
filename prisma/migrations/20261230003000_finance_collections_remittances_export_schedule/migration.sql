-- FIN-003 collections log and promises to pay, FIN-011 tax remittances, FIN-010 monthly accounting export schedule, FIN-007 money-out matches. Additive only.
-- CreateEnum
CREATE TYPE "CollectionNoteKind" AS ENUM ('NOTE', 'CALL', 'VISIT', 'PROMISE');

-- CreateEnum
CREATE TYPE "CollectionPromiseStatus" AS ENUM ('OPEN', 'KEPT', 'BROKEN', 'CANCELLED');

-- AlterEnum
ALTER TYPE "BankMatchKind" ADD VALUE 'PAYMENT_OUT';

-- CreateTable
CREATE TABLE "collection_notes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "invoiceId" TEXT,
    "kind" "CollectionNoteKind" NOT NULL DEFAULT 'NOTE',
    "body" TEXT NOT NULL,
    "promisedAmount" DECIMAL(18,2),
    "promisedFor" DATE,
    "promiseStatus" "CollectionPromiseStatus",
    "paidSincePromise" DECIMAL(18,2),
    "promiseClosedAt" TIMESTAMP(3),
    "promiseClosedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collection_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_remittances" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" "TaxKind" NOT NULL,
    "period" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "paidOn" DATE NOT NULL,
    "paidFrom" TEXT NOT NULL DEFAULT 'bank',
    "reference" TEXT,
    "note" TEXT,
    "journalId" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "voidedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tax_remittances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounting_export_schedules" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "recipients" TEXT[],
    "format" TEXT NOT NULL DEFAULT 'xlsx',
    "sendOnDay" INTEGER NOT NULL DEFAULT 5,
    "lastSentPeriod" TEXT,
    "lastSentAt" TIMESTAMP(3),
    "lastError" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "accounting_export_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "collection_notes_tenantId_clientId_createdAt_idx" ON "collection_notes"("tenantId", "clientId", "createdAt");

-- CreateIndex
CREATE INDEX "collection_notes_tenantId_promiseStatus_promisedFor_idx" ON "collection_notes"("tenantId", "promiseStatus", "promisedFor");

-- CreateIndex
CREATE INDEX "collection_notes_invoiceId_idx" ON "collection_notes"("invoiceId");

-- CreateIndex
CREATE INDEX "tax_remittances_tenantId_period_idx" ON "tax_remittances"("tenantId", "period");

-- CreateIndex
CREATE INDEX "tax_remittances_tenantId_kind_paidOn_idx" ON "tax_remittances"("tenantId", "kind", "paidOn");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_export_schedules_tenantId_key" ON "accounting_export_schedules"("tenantId");

-- CreateIndex
CREATE INDEX "accounting_export_schedules_enabled_idx" ON "accounting_export_schedules"("enabled");

-- AddForeignKey
ALTER TABLE "collection_notes" ADD CONSTRAINT "collection_notes_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_notes" ADD CONSTRAINT "collection_notes_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_notes" ADD CONSTRAINT "collection_notes_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "client_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_remittances" ADD CONSTRAINT "tax_remittances_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_export_schedules" ADD CONSTRAINT "accounting_export_schedules_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

