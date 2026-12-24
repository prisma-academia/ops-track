-- PLAT-002: keep the station/truck counts the demo form already asks for.
-- AlterTable
ALTER TABLE "demo_requests" ADD COLUMN     "stationCount" INTEGER,
ADD COLUMN     "truckCount" INTEGER;

