-- FIN-003: credit hold on clients, reminder tracking on invoices
-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "creditHoldAt" TIMESTAMP(3),
ADD COLUMN     "creditHoldReason" TEXT,
ADD COLUMN     "creditHoldSource" TEXT;

-- AlterTable
ALTER TABLE "client_invoices" ADD COLUMN     "lastReminderAt" TIMESTAMP(3),
ADD COLUMN     "remindersSent" INTEGER NOT NULL DEFAULT 0;

