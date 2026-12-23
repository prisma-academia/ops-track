-- CON-004: console coupons (platform catalogue + per-workspace redemptions) and staff invoice voids. Additive only.
-- CreateEnum
CREATE TYPE "BillingCouponDuration" AS ENUM ('ONCE', 'REPEATING', 'FOREVER');

-- AlterTable
ALTER TABLE "billing_invoices" ADD COLUMN     "couponRedemptionId" TEXT,
ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedById" TEXT;

-- CreateTable
CREATE TABLE "billing_coupons" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "percentOffBps" INTEGER,
    "amountOffKobo" BIGINT,
    "duration" "BillingCouponDuration" NOT NULL DEFAULT 'ONCE',
    "durationPeriods" INTEGER,
    "maxRedemptions" INTEGER,
    "redeemBy" TIMESTAMP(3),
    "planCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "BillingCatalogStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_coupons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_coupon_redemptions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "couponId" TEXT NOT NULL,
    "periods" INTEGER,
    "endedAt" TIMESTAMP(3),
    "endedReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_coupon_redemptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_coupons_code_key" ON "billing_coupons"("code");

-- CreateIndex
CREATE INDEX "billing_coupon_redemptions_tenantId_endedAt_idx" ON "billing_coupon_redemptions"("tenantId", "endedAt");

-- CreateIndex
CREATE UNIQUE INDEX "billing_coupon_redemptions_couponId_tenantId_key" ON "billing_coupon_redemptions"("couponId", "tenantId");

-- CreateIndex
CREATE INDEX "billing_invoices_couponRedemptionId_idx" ON "billing_invoices"("couponRedemptionId");

-- AddForeignKey
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_couponRedemptionId_fkey" FOREIGN KEY ("couponRedemptionId") REFERENCES "billing_coupon_redemptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_coupon_redemptions" ADD CONSTRAINT "billing_coupon_redemptions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_coupon_redemptions" ADD CONSTRAINT "billing_coupon_redemptions_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "billing_coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

