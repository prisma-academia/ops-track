-- CON-003: tenant lifecycle (read-only, scheduled deletion) and four-eyes approvals for console actions. Additive only.
-- CreateEnum
CREATE TYPE "PlatformApprovalStatus" AS ENUM ('PENDING', 'EXECUTED', 'REJECTED', 'CANCELLED', 'EXPIRED');

-- AlterEnum
ALTER TYPE "TenantStatus" ADD VALUE 'PENDING_DELETION';

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "deletionDueAt" TIMESTAMP(3),
ADD COLUMN     "readOnlyAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "platform_approvals" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "tenantId" TEXT,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "reason" TEXT NOT NULL,
    "status" "PlatformApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "executedAt" TIMESTAMP(3),

    CONSTRAINT "platform_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "platform_approvals_status_requestedAt_idx" ON "platform_approvals"("status", "requestedAt");

-- CreateIndex
CREATE INDEX "platform_approvals_tenantId_requestedAt_idx" ON "platform_approvals"("tenantId", "requestedAt");

-- CreateIndex
CREATE INDEX "platform_approvals_kind_targetId_status_idx" ON "platform_approvals"("kind", "targetId", "status");
