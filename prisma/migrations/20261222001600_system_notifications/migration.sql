-- BIL-013: system notices (billing) have no human sender.
-- DropForeignKey
ALTER TABLE "notification_messages" DROP CONSTRAINT "notification_messages_createdById_fkey";

-- AlterTable
ALTER TABLE "notification_messages" ALTER COLUMN "createdById" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "notification_messages" ADD CONSTRAINT "notification_messages_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "TenantUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

