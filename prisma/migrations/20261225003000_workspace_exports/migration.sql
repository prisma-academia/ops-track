-- BIL-011 / TEN-004: owner-requested workspace exports (additive).
-- CreateTable
CREATE TABLE "workspace_exports" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requestedById" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "objectKey" TEXT,
    "content" BYTEA,
    "sizeBytes" INTEGER,
    "manifest" JSONB,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "workspace_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "workspace_exports_tenantId_requestedAt_idx" ON "workspace_exports"("tenantId", "requestedAt");

-- CreateIndex
CREATE INDEX "workspace_exports_status_requestedAt_idx" ON "workspace_exports"("status", "requestedAt");

-- AddForeignKey
ALTER TABLE "workspace_exports" ADD CONSTRAINT "workspace_exports_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

