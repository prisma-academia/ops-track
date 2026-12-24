-- FLT-004: delivery types and internal transfers
-- CreateEnum
CREATE TYPE "DeliveryType" AS ENUM ('STATION_RECEIPT', 'CUSTOMER_DROP', 'EX_DEPOT_PICKUP');

-- AlterTable
ALTER TABLE "fleet_sales" ADD COLUMN     "deliveryType" "DeliveryType" NOT NULL DEFAULT 'CUSTOMER_DROP',
ADD COLUMN     "isTransfer" BOOLEAN NOT NULL DEFAULT false;


-- Backfill: station drops are station receipts; those to an INTERNAL organisation's station are transfers.
UPDATE "fleet_sales" SET "deliveryType" = 'STATION_RECEIPT' WHERE "stationId" IS NOT NULL;
UPDATE "fleet_sales" d SET "isTransfer" = true
  FROM "stations" s JOIN "organizations" o ON o."id" = s."organizationId"
  WHERE d."stationId" = s."id" AND o."type" = 'INTERNAL';
