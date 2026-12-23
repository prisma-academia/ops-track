-- COM-003: client team members (own login and role). COM-005: offline prepaid allowance switch and the allowance a fill was pumped under.
CREATE TYPE "ClientMemberRole" AS ENUM ('ADMIN', 'FINANCE', 'VIEWER');

-- CreateEnum
CREATE TYPE "ClientMemberStatus" AS ENUM ('INVITED', 'ACTIVE', 'DISABLED');

-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "offlineAllowance" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "client_fuel_orders" ADD COLUMN     "offlineAllowanceId" TEXT;

-- CreateTable
CREATE TABLE "client_members" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "role" "ClientMemberRole" NOT NULL DEFAULT 'VIEWER',
    "status" "ClientMemberStatus" NOT NULL DEFAULT 'INVITED',
    "passwordHash" TEXT,
    "inviteTokenHash" TEXT,
    "inviteExpiresAt" TIMESTAMP(3),
    "invitedById" TEXT,
    "failedLoginAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_members_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_members_inviteTokenHash_key" ON "client_members"("inviteTokenHash");

-- CreateIndex
CREATE INDEX "client_members_tenantId_idx" ON "client_members"("tenantId");

-- CreateIndex
CREATE INDEX "client_members_clientId_idx" ON "client_members"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "client_members_tenantId_email_key" ON "client_members"("tenantId", "email");

-- CreateIndex
CREATE INDEX "client_fuel_orders_offlineAllowanceId_idx" ON "client_fuel_orders"("offlineAllowanceId");

-- AddForeignKey
ALTER TABLE "client_members" ADD CONSTRAINT "client_members_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_members" ADD CONSTRAINT "client_members_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

