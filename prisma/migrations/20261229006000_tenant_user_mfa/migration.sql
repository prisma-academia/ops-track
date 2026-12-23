-- ID-005: optional TOTP two-step sign-in for workspace staff. Additive only.
-- AlterTable
ALTER TABLE "TenantUser" ADD COLUMN     "mfaEnabledAt" TIMESTAMP(3),
ADD COLUMN     "mfaLastStep" INTEGER,
ADD COLUMN     "mfaRecoveryHashes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "mfaSecretEnc" TEXT;
