-- ID-005: TOTP MFA for platform staff + step-up timestamp on sessions.
-- AlterEnum
ALTER TYPE "SessionScope" ADD VALUE 'MFA_PENDING';

-- AlterTable
ALTER TABLE "PlatformUser" ADD COLUMN     "mfaEnabledAt" TIMESTAMP(3),
ADD COLUMN     "mfaLastStep" INTEGER,
ADD COLUMN     "mfaRecoveryHashes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "mfaSecretEnc" TEXT;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "mfaAt" TIMESTAMP(3);

