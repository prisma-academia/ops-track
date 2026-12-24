-- SEC-003: give the last two tenant-owned child tables their own tenantId so
-- the Prisma tenant guard can scope them. Backfilled from the parent row.

-- DippingClosing ← DippingSession
ALTER TABLE "dipping_closings" ADD COLUMN "tenantId" TEXT;
UPDATE "dipping_closings" AS c
SET "tenantId" = s."tenantId"
FROM "dipping_sessions" AS s
WHERE s."id" = c."sessionId" AND c."tenantId" IS NULL;
ALTER TABLE "dipping_closings" ALTER COLUMN "tenantId" SET NOT NULL;
CREATE INDEX "dipping_closings_tenantId_idx" ON "dipping_closings"("tenantId");
ALTER TABLE "dipping_closings" ADD CONSTRAINT "dipping_closings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- TruckMaintenanceHistory ← Truck
ALTER TABLE "fleet_truck_maintenance_history" ADD COLUMN "tenantId" TEXT;
UPDATE "fleet_truck_maintenance_history" AS m
SET "tenantId" = t."tenantId"
FROM "fleet_trucks" AS t
WHERE t."id" = m."truckId" AND m."tenantId" IS NULL;
ALTER TABLE "fleet_truck_maintenance_history" ALTER COLUMN "tenantId" SET NOT NULL;
CREATE INDEX "fleet_truck_maintenance_history_tenantId_idx" ON "fleet_truck_maintenance_history"("tenantId");
ALTER TABLE "fleet_truck_maintenance_history" ADD CONSTRAINT "fleet_truck_maintenance_history_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
