-- PERF-001 (H-3): date-bounded fleet P&L and order lists.
-- CreateIndex
CREATE INDEX "fleet_orders_tenantId_createdAt_idx" ON "fleet_orders"("tenantId", "createdAt");

