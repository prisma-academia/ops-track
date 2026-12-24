-- ID-002: per-user approval limits.
-- AlterTable
ALTER TABLE "TenantUser" ADD COLUMN     "approvalLimit" DECIMAL(14,2);

