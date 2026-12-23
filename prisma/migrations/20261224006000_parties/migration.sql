-- DM-004: Party + PartyRole beside the legacy counterparty tables (additive only).
-- CreateEnum
CREATE TYPE "PartyKind" AS ENUM ('ORGANIZATION', 'PERSON');

-- CreateEnum
CREATE TYPE "PartyStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'MERGED');

-- CreateEnum
CREATE TYPE "PartyRoleType" AS ENUM ('CUSTOMER', 'CLIENT_ACCOUNT_HOLDER', 'SUPPLIER', 'TRANSPORTER', 'INTERNAL_COMPANY', 'EXTERNAL_STATION_OWNER');

-- CreateTable
CREATE TABLE "parties" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" "PartyKind" NOT NULL DEFAULT 'ORGANIZATION',
    "legalName" TEXT NOT NULL,
    "tradingName" TEXT,
    "matchKey" TEXT NOT NULL,
    "rcNumber" TEXT,
    "tin" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "phoneKey" TEXT,
    "address" TEXT,
    "state" TEXT,
    "lga" TEXT,
    "contactPerson" TEXT,
    "contactPhone" TEXT,
    "status" "PartyStatus" NOT NULL DEFAULT 'ACTIVE',
    "mergedIntoId" TEXT,
    "mergedAt" TIMESTAMP(3),
    "mergedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "parties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "party_roles" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "partyId" TEXT NOT NULL,
    "role" "PartyRoleType" NOT NULL,
    "sourceType" TEXT,
    "sourceId" TEXT,
    "terms" JSONB NOT NULL DEFAULT '{}',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "party_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "party_duplicate_dismissals" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "partyAId" TEXT NOT NULL,
    "partyBId" TEXT NOT NULL,
    "dismissedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "party_duplicate_dismissals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "parties_tenantId_status_idx" ON "parties"("tenantId", "status");

-- CreateIndex
CREATE INDEX "parties_tenantId_matchKey_idx" ON "parties"("tenantId", "matchKey");

-- CreateIndex
CREATE INDEX "parties_tenantId_tin_idx" ON "parties"("tenantId", "tin");

-- CreateIndex
CREATE INDEX "parties_tenantId_phoneKey_idx" ON "parties"("tenantId", "phoneKey");

-- CreateIndex
CREATE INDEX "party_roles_tenantId_partyId_idx" ON "party_roles"("tenantId", "partyId");

-- CreateIndex
CREATE INDEX "party_roles_tenantId_role_idx" ON "party_roles"("tenantId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "party_roles_tenantId_sourceType_sourceId_role_key" ON "party_roles"("tenantId", "sourceType", "sourceId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "party_duplicate_dismissals_tenantId_partyAId_partyBId_key" ON "party_duplicate_dismissals"("tenantId", "partyAId", "partyBId");

-- AddForeignKey
ALTER TABLE "parties" ADD CONSTRAINT "parties_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parties" ADD CONSTRAINT "parties_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_roles" ADD CONSTRAINT "party_roles_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_roles" ADD CONSTRAINT "party_roles_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "parties"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_duplicate_dismissals" ADD CONSTRAINT "party_duplicate_dismissals_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

