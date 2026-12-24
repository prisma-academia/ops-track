-- DM-011: nightly data-integrity findings (platform-owned).
-- CreateTable
CREATE TABLE "integrity_findings" (
    "id" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "tenantId" TEXT,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "detail" JSONB,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "integrity_findings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "integrity_findings_resolvedAt_severity_idx" ON "integrity_findings"("resolvedAt", "severity");

-- CreateIndex
CREATE INDEX "integrity_findings_tenantId_idx" ON "integrity_findings"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "integrity_findings_rule_subjectType_subjectId_key" ON "integrity_findings"("rule", "subjectType", "subjectId");

-- AddForeignKey
ALTER TABLE "integrity_findings" ADD CONSTRAINT "integrity_findings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

