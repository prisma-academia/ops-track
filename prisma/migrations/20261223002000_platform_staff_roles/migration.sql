-- CON-001: console staff roles; existing super admins become OWNER (no lockout).
-- CreateEnum
CREATE TYPE "PlatformStaffRole" AS ENUM ('OWNER', 'OPS_ADMIN', 'BILLING', 'SUPPORT', 'COMMS', 'READ_ONLY', 'CUSTOM');

-- AlterTable
ALTER TABLE "PlatformUser" ADD COLUMN     "staffRole" "PlatformStaffRole" NOT NULL DEFAULT 'CUSTOM';


-- Existing super admins keep full access as OWNER; everyone else keeps their hand-picked permissions (CUSTOM).
UPDATE "PlatformUser" SET "staffRole" = 'OWNER' WHERE "isSuperAdmin" = true;
