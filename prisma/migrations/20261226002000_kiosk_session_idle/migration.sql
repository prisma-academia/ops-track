-- ID-004: per-session idle limit (station kiosk sessions end after inactivity on the server too)
-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "idleLimitSec" INTEGER;
