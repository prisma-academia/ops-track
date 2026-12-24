-- PERF-001 (H-1): date-bounded sales reports and debt-repayment lookups.
-- CreateIndex
CREATE INDEX "sales_logs_tenantId_logDate_idx" ON "sales_logs"("tenantId", "logDate");

-- CreateIndex
CREATE INDEX "sales_logs_parentdeliveryId_idx" ON "sales_logs"("parentdeliveryId");

