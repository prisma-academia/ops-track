-- BIL-015 settlement statements, CON-009 support desk, TEN-004 carrying out workspace deletion. Additive only.
-- CreateEnum
CREATE TYPE "SupportTicketStatus" AS ENUM ('OPEN', 'PENDING', 'ON_HOLD', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "SupportTicketPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "SupportChannel" AS ENUM ('IN_APP', 'EMAIL', 'WHATSAPP', 'CONSOLE');

-- CreateTable
CREATE TABLE "billing_settlements" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'yusr',
    "providerSettlementId" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'test',
    "status" TEXT NOT NULL DEFAULT 'NEEDS_REVIEW',
    "currency" TEXT NOT NULL DEFAULT 'NGN',
    "grossKobo" BIGINT NOT NULL DEFAULT 0,
    "feeKobo" BIGINT NOT NULL DEFAULT 0,
    "netKobo" BIGINT NOT NULL DEFAULT 0,
    "expectedGrossKobo" BIGINT NOT NULL DEFAULT 0,
    "lineCount" INTEGER NOT NULL DEFAULT 0,
    "matchedCount" INTEGER NOT NULL DEFAULT 0,
    "problemCount" INTEGER NOT NULL DEFAULT 0,
    "problems" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "settlementAccount" TEXT,
    "settledAt" TIMESTAMP(3),
    "webhookEventId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "reviewNote" TEXT,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_settlement_lines" (
    "id" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "providerTxnId" TEXT,
    "reference" TEXT,
    "amountKobo" BIGINT NOT NULL,
    "feeKobo" BIGINT NOT NULL DEFAULT 0,
    "netKobo" BIGINT NOT NULL,
    "attemptId" TEXT,
    "invoiceId" TEXT,
    "tenantId" TEXT,
    "result" TEXT NOT NULL,
    "note" TEXT,

    CONSTRAINT "billing_settlement_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_tickets" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "tenantId" TEXT,
    "channel" "SupportChannel" NOT NULL,
    "status" "SupportTicketStatus" NOT NULL DEFAULT 'OPEN',
    "priority" "SupportTicketPriority" NOT NULL DEFAULT 'NORMAL',
    "subject" TEXT NOT NULL,
    "requesterUserId" TEXT,
    "requesterName" TEXT,
    "requesterEmail" TEXT,
    "requesterPhone" TEXT,
    "assignedToId" TEXT,
    "firstResponseDueAt" TIMESTAMP(3) NOT NULL,
    "resolutionDueAt" TIMESTAMP(3) NOT NULL,
    "firstRespondedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "csatScore" INTEGER,
    "csatComment" TEXT,
    "csatAt" TIMESTAMP(3),
    "externalThreadKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "support_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_ticket_messages" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "tenantId" TEXT,
    "authorType" TEXT NOT NULL,
    "authorId" TEXT,
    "authorName" TEXT,
    "body" TEXT NOT NULL,
    "internal" BOOLEAN NOT NULL DEFAULT false,
    "channel" "SupportChannel" NOT NULL,
    "deliveryStatus" TEXT,
    "deliveryError" TEXT,
    "externalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_ticket_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_macros" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "setStatus" "SupportTicketStatus",
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "support_macros_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_deletions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "error" TEXT,
    "retainedInvoices" INTEGER NOT NULL DEFAULT 0,
    "summary" JSONB,

    CONSTRAINT "tenant_deletions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retained_billing_invoices" (
    "id" TEXT NOT NULL,
    "number" TEXT,
    "formerTenantId" TEXT NOT NULL,
    "buyerLabel" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'NGN',
    "subtotalKobo" BIGINT NOT NULL,
    "vatKobo" BIGINT NOT NULL,
    "totalKobo" BIGINT NOT NULL,
    "amountPaidKobo" BIGINT NOT NULL,
    "periodStart" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3),
    "issuedAt" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "voidedAt" TIMESTAMP(3),
    "lines" JSONB NOT NULL,
    "payments" JSONB NOT NULL,
    "originalCreatedAt" TIMESTAMP(3) NOT NULL,
    "retainedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retainUntil" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "retained_billing_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_settlements_providerSettlementId_key" ON "billing_settlements"("providerSettlementId");

-- CreateIndex
CREATE INDEX "billing_settlements_status_settledAt_idx" ON "billing_settlements"("status", "settledAt");

-- CreateIndex
CREATE INDEX "billing_settlements_settledAt_idx" ON "billing_settlements"("settledAt");

-- CreateIndex
CREATE INDEX "billing_settlement_lines_settlementId_idx" ON "billing_settlement_lines"("settlementId");

-- CreateIndex
CREATE INDEX "billing_settlement_lines_providerTxnId_idx" ON "billing_settlement_lines"("providerTxnId");

-- CreateIndex
CREATE INDEX "billing_settlement_lines_tenantId_idx" ON "billing_settlement_lines"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "support_tickets_number_key" ON "support_tickets"("number");

-- CreateIndex
CREATE INDEX "support_tickets_status_priority_lastMessageAt_idx" ON "support_tickets"("status", "priority", "lastMessageAt");

-- CreateIndex
CREATE INDEX "support_tickets_tenantId_createdAt_idx" ON "support_tickets"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "support_tickets_assignedToId_status_idx" ON "support_tickets"("assignedToId", "status");

-- CreateIndex
CREATE INDEX "support_tickets_channel_externalThreadKey_idx" ON "support_tickets"("channel", "externalThreadKey");

-- CreateIndex
CREATE UNIQUE INDEX "support_ticket_messages_externalId_key" ON "support_ticket_messages"("externalId");

-- CreateIndex
CREATE INDEX "support_ticket_messages_ticketId_createdAt_idx" ON "support_ticket_messages"("ticketId", "createdAt");

-- CreateIndex
CREATE INDEX "support_ticket_messages_tenantId_idx" ON "support_ticket_messages"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "support_macros_name_key" ON "support_macros"("name");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_deletions_tenantId_key" ON "tenant_deletions"("tenantId");

-- CreateIndex
CREATE INDEX "tenant_deletions_status_startedAt_idx" ON "tenant_deletions"("status", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "retained_billing_invoices_number_key" ON "retained_billing_invoices"("number");

-- CreateIndex
CREATE INDEX "retained_billing_invoices_formerTenantId_idx" ON "retained_billing_invoices"("formerTenantId");

-- CreateIndex
CREATE INDEX "retained_billing_invoices_retainUntil_idx" ON "retained_billing_invoices"("retainUntil");

-- AddForeignKey
ALTER TABLE "billing_settlement_lines" ADD CONSTRAINT "billing_settlement_lines_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "billing_settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_ticket_messages" ADD CONSTRAINT "support_ticket_messages_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "support_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_ticket_messages" ADD CONSTRAINT "support_ticket_messages_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

