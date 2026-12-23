-- FLT-012 (US-10.3): transporter portal logins, who answered a trip offer, who disputed a settlement. Additive only.
-- CreateEnum
CREATE TYPE "TransporterMemberRole" AS ENUM ('ADMIN', 'OPERATIONS', 'FINANCE', 'VIEWER');

-- CreateEnum
CREATE TYPE "TransporterMemberStatus" AS ENUM ('INVITED', 'ACTIVE', 'DISABLED');

-- AlterEnum
ALTER TYPE "ActorType" ADD VALUE 'TRANSPORTER';

-- AlterEnum
ALTER TYPE "SessionUserType" ADD VALUE 'TRANSPORTER';

-- AlterTable
ALTER TABLE "fleet_trip_settlements" ADD COLUMN     "disputedAt" TIMESTAMP(3),
ADD COLUMN     "disputedByMemberId" TEXT;

-- AlterTable
ALTER TABLE "fleet_transport_invitations" ADD COLUMN     "respondedByMemberId" TEXT,
ADD COLUMN     "transportId" TEXT;

-- CreateTable
CREATE TABLE "fleet_transporter_members" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "transporterId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "phone" TEXT,
    "role" "TransporterMemberRole" NOT NULL DEFAULT 'VIEWER',
    "status" "TransporterMemberStatus" NOT NULL DEFAULT 'INVITED',
    "passwordHash" TEXT,
    "inviteTokenHash" TEXT,
    "inviteExpiresAt" TIMESTAMP(3),
    "invitedById" TEXT,
    "failedLoginAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fleet_transporter_members_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fleet_transporter_members_inviteTokenHash_key" ON "fleet_transporter_members"("inviteTokenHash");

-- CreateIndex
CREATE INDEX "fleet_transporter_members_tenantId_idx" ON "fleet_transporter_members"("tenantId");

-- CreateIndex
CREATE INDEX "fleet_transporter_members_transporterId_idx" ON "fleet_transporter_members"("transporterId");

-- CreateIndex
CREATE UNIQUE INDEX "fleet_transporter_members_tenantId_email_key" ON "fleet_transporter_members"("tenantId", "email");

-- AddForeignKey
ALTER TABLE "fleet_transporter_members" ADD CONSTRAINT "fleet_transporter_members_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fleet_transporter_members" ADD CONSTRAINT "fleet_transporter_members_transporterId_fkey" FOREIGN KEY ("transporterId") REFERENCES "fleet_transporters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

