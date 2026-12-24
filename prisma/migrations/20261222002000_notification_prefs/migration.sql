-- NOT-003: per-user notification preferences and quiet hours.
-- AlterTable
ALTER TABLE "TenantUser" ADD COLUMN     "notificationPrefs" JSONB;

