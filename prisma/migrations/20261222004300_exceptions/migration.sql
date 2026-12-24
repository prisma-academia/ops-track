-- EXC-001: exceptions (routing, SLA, escalation, typed resolution) on tickets
-- CreateEnum
CREATE TYPE "ExceptionSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TicketStatus" ADD VALUE 'TRIAGED';
ALTER TYPE "TicketStatus" ADD VALUE 'INVESTIGATING';
ALTER TYPE "TicketStatus" ADD VALUE 'ESCALATED';

-- AlterTable
ALTER TABLE "tickets" ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "dueAt" TIMESTAMP(3),
ADD COLUMN     "escalatedAt" TIMESTAMP(3),
ADD COLUMN     "escalationLevel" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "ownerId" TEXT,
ADD COLUMN     "resolutionType" TEXT,
ADD COLUMN     "resolvedAt" TIMESTAMP(3),
ADD COLUMN     "resolvedById" TEXT,
ADD COLUMN     "severity" "ExceptionSeverity" NOT NULL DEFAULT 'MEDIUM',
ADD COLUMN     "verifiedById" TEXT;

-- CreateIndex
CREATE INDEX "tickets_tenantId_status_dueAt_idx" ON "tickets"("tenantId", "status", "dueAt");

-- CreateIndex
CREATE INDEX "tickets_ownerId_idx" ON "tickets"("ownerId");

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "TenantUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "TenantUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "TenantUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Severity by category for existing tickets.
UPDATE "tickets" SET "severity" = 'HIGH' WHERE "category" IN ('INCIDENT_REPORT', 'CASH_DISCREPANCY');
UPDATE "tickets" SET "severity" = 'LOW' WHERE "category" = 'OTHER';

-- Existing open tickets get a fresh 72-hour SLA from now, so the first
-- escalation run doesn't escalate the whole backlog at once.
UPDATE "tickets" SET "dueAt" = now() + interval '72 hours'
WHERE "status" IN ('OPEN', 'PENDING_APPROVAL', 'APPROVED');
