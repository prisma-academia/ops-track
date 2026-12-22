-- FLT-002: trip timestamps and settings snapshot
-- AlterTable
ALTER TABLE "fleet_transports" ADD COLUMN     "arrivedAt" TIMESTAMP(3),
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "departedAt" TIMESTAMP(3),
ADD COLUMN     "fleetSettingsSnapshot" JSONB,
ADD COLUMN     "loadedAt" TIMESTAMP(3);


-- Backfill: until now a trip was created as it left the depot, and closing it was its last update.
UPDATE "fleet_transports" SET "departedAt" = "createdAt";
UPDATE "fleet_transports" SET "completedAt" = "updatedAt" WHERE "status" IN ('COMPLETED', 'LOSS');
UPDATE "fleet_transports" SET "cancelledAt" = "updatedAt" WHERE "status" = 'CANCELLED';
