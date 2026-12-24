-- Q6 (BIL-013): an add-on price rise reaches existing subscribers only 30 days after the notice.

-- CreateTable
CREATE TABLE "billing_addon_price_changes" (
    "id" TEXT NOT NULL,
    "addonId" TEXT NOT NULL,
    "oldPriceKobo" BIGINT NOT NULL,
    "newPriceKobo" BIGINT NOT NULL,
    "effectiveAt" TIMESTAMP(3) NOT NULL,
    "subscribersNotified" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_addon_price_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_addon_price_locks" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "addonId" TEXT NOT NULL,
    "priceChangeId" TEXT NOT NULL,
    "unitPriceKobo" BIGINT NOT NULL,
    "lockedUntil" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_addon_price_locks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "billing_addon_price_changes_addonId_effectiveAt_idx" ON "billing_addon_price_changes"("addonId", "effectiveAt");

-- CreateIndex
CREATE INDEX "billing_addon_price_locks_tenantId_addonId_lockedUntil_idx" ON "billing_addon_price_locks"("tenantId", "addonId", "lockedUntil");

-- CreateIndex
CREATE UNIQUE INDEX "billing_addon_price_locks_tenantId_priceChangeId_key" ON "billing_addon_price_locks"("tenantId", "priceChangeId");

-- AddForeignKey
ALTER TABLE "billing_addon_price_changes" ADD CONSTRAINT "billing_addon_price_changes_addonId_fkey" FOREIGN KEY ("addonId") REFERENCES "billing_addons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_addon_price_locks" ADD CONSTRAINT "billing_addon_price_locks_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_addon_price_locks" ADD CONSTRAINT "billing_addon_price_locks_addonId_fkey" FOREIGN KEY ("addonId") REFERENCES "billing_addons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_addon_price_locks" ADD CONSTRAINT "billing_addon_price_locks_priceChangeId_fkey" FOREIGN KEY ("priceChangeId") REFERENCES "billing_addon_price_changes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
