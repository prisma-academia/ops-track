-- D-65: KYC documents are kept by private object key, not public link
-- AlterTable
ALTER TABLE "client_kyc_documents" ADD COLUMN     "storageKey" TEXT,
ALTER COLUMN "url" DROP NOT NULL;

