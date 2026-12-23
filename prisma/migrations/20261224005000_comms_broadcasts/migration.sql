-- CON-006: console broadcasts (campaigns + one message per recipient and channel)
-- CreateEnum
CREATE TYPE "CommsCampaignStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'SENDING', 'SENT', 'PARTIAL', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CommsBroadcastChannel" AS ENUM ('EMAIL', 'WHATSAPP', 'IN_APP', 'PUSH');

-- CreateEnum
CREATE TYPE "CommsMessageStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SKIPPED', 'CANCELLED');

-- CreateTable
CREATE TABLE "comms_campaigns" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "templateKey" TEXT NOT NULL,
    "channels" "CommsBroadcastChannel"[],
    "audience" JSONB NOT NULL DEFAULT '{}',
    "data" JSONB NOT NULL DEFAULT '{}',
    "status" "CommsCampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "scheduledAt" TIMESTAMP(3),
    "ratePerMinute" INTEGER NOT NULL DEFAULT 60,
    "respectQuietHours" BOOLEAN NOT NULL DEFAULT true,
    "recipientCount" INTEGER NOT NULL DEFAULT 0,
    "materializedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_messages" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channel" "CommsBroadcastChannel" NOT NULL,
    "status" "CommsMessageStatus" NOT NULL DEFAULT 'PENDING',
    "locale" TEXT NOT NULL DEFAULT 'en',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "providerMessageId" TEXT,
    "inboxMessageId" TEXT,
    "error" TEXT,
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "comms_campaigns_status_scheduledAt_idx" ON "comms_campaigns"("status", "scheduledAt");

-- CreateIndex
CREATE INDEX "comms_messages_campaignId_status_nextAttemptAt_idx" ON "comms_messages"("campaignId", "status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "comms_messages_tenantId_idx" ON "comms_messages"("tenantId");

-- CreateIndex
CREATE INDEX "comms_messages_providerMessageId_idx" ON "comms_messages"("providerMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "comms_messages_campaignId_userId_channel_key" ON "comms_messages"("campaignId", "userId", "channel");

-- AddForeignKey
ALTER TABLE "comms_campaigns" ADD CONSTRAINT "comms_campaigns_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "PlatformUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_messages" ADD CONSTRAINT "comms_messages_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "comms_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_messages" ADD CONSTRAINT "comms_messages_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

