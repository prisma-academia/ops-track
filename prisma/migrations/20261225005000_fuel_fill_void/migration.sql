-- COM-002 (L14): a supervisor can void a dispensed client fill; the money is reversed.
-- AlterEnum
ALTER TYPE "ClientFuelOrderStatus" ADD VALUE 'VOIDED';

-- AlterTable
ALTER TABLE "client_fuel_orders" ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedAt" TIMESTAMP(3),
ADD COLUMN     "voidedById" TEXT;
