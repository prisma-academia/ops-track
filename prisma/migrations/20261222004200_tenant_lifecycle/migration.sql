-- TEN-002: tenant lifecycle stamps
-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "statusReason" TEXT,
ADD COLUMN     "suspendedAt" TIMESTAMP(3);


-- Workspaces already suspended start their archive clock now, so none is archived on the first run.
UPDATE "Tenant" SET "suspendedAt" = now() WHERE "status" = 'SUSPENDED';
