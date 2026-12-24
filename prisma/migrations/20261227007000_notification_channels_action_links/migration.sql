-- NOT-004: provider ids and delivery receipts on notification deliveries; NOT-005: approval links (additive).

-- AlterTable
ALTER TABLE "notification_deliveries" ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "providerMessageId" TEXT;

-- CreateTable
CREATE TABLE "action_links" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "outcome" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "action_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "action_links_tokenHash_key" ON "action_links"("tokenHash");

-- CreateIndex
CREATE INDEX "action_links_tenantId_kind_targetId_idx" ON "action_links"("tenantId", "kind", "targetId");

-- CreateIndex
CREATE INDEX "action_links_userId_expiresAt_idx" ON "action_links"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "notification_deliveries_providerMessageId_idx" ON "notification_deliveries"("providerMessageId");

-- AddForeignKey
ALTER TABLE "action_links" ADD CONSTRAINT "action_links_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

