-- NOT-001: honest message statuses (QUEUED/PARTIAL/FAILED) and per-delivery
-- retry bookkeeping. ADD VALUE is safe in a transaction on PostgreSQL 12+ as
-- long as the new values are not used in the same transaction.

-- AlterEnum

ALTER TYPE "NotificationMessageStatus" ADD VALUE 'QUEUED';
ALTER TYPE "NotificationMessageStatus" ADD VALUE 'PARTIAL';
ALTER TYPE "NotificationMessageStatus" ADD VALUE 'FAILED';

-- DropIndex
DROP INDEX "notification_deliveries_messageId_idx";

-- AlterTable
ALTER TABLE "notification_deliveries" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sentAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "notification_deliveries_messageId_status_idx" ON "notification_deliveries"("messageId", "status");

