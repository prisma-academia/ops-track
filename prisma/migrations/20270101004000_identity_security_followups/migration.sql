-- Q5 follow-up: two-step enrolment grace period (workspace setting, default 14 days) and when it started per person.
ALTER TABLE "Tenant" ADD COLUMN "staffMfaGraceDays" INTEGER NOT NULL DEFAULT 14;
ALTER TABLE "TenantUser" ADD COLUMN "mfaGraceStartedAt" TIMESTAMP(3);

-- ID-002 follow-up: approval limits per expense category or per station (additive to TenantUser.approvalLimit).
-- CreateTable
CREATE TABLE "user_approval_limits" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "category" "ExpenseCategory",
    "stationId" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_approval_limits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_approval_limits_tenantId_idx" ON "user_approval_limits"("tenantId");

-- CreateIndex
CREATE INDEX "user_approval_limits_userId_idx" ON "user_approval_limits"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "user_approval_limits_tenantId_userId_category_key" ON "user_approval_limits"("tenantId", "userId", "category");

-- CreateIndex
CREATE UNIQUE INDEX "user_approval_limits_tenantId_userId_stationId_key" ON "user_approval_limits"("tenantId", "userId", "stationId");

-- AddForeignKey
ALTER TABLE "user_approval_limits" ADD CONSTRAINT "user_approval_limits_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_approval_limits" ADD CONSTRAINT "user_approval_limits_userId_fkey" FOREIGN KEY ("userId") REFERENCES "TenantUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_approval_limits" ADD CONSTRAINT "user_approval_limits_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
