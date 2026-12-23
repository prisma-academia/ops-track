-- COM-001: client account stages and KYC documents (existing clients stay ACTIVE)
-- CreateEnum
CREATE TYPE "ClientAccountStage" AS ENUM ('APPLIED', 'UNDER_REVIEW', 'ACTIVE', 'DECLINED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ClientKycType" AS ENUM ('CAC_CERTIFICATE', 'TIN', 'DIRECTOR_ID', 'OTHER');

-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "accountStage" "ClientAccountStage" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedById" TEXT,
ADD COLUMN     "stageReason" TEXT,
ADD COLUMN     "tin" TEXT;

-- CreateTable
CREATE TABLE "client_kyc_documents" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "type" "ClientKycType" NOT NULL,
    "number" TEXT,
    "url" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_kyc_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_kyc_documents_tenantId_clientId_idx" ON "client_kyc_documents"("tenantId", "clientId");

-- AddForeignKey
ALTER TABLE "client_kyc_documents" ADD CONSTRAINT "client_kyc_documents_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_kyc_documents" ADD CONSTRAINT "client_kyc_documents_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

