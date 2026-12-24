-- ID-007 / ID-008 follow-ups. Additive only.
-- ID-007: the console role template last applied to a staff member (role drift).
-- AlterTable
ALTER TABLE "PlatformUser" ADD COLUMN     "roleTemplateId" TEXT;

-- ID-008: the support session a state change or journal was made in.
-- AlterTable
ALTER TABLE "journals" ADD COLUMN     "impersonationId" TEXT;

-- AlterTable
ALTER TABLE "state_transitions" ADD COLUMN     "impersonationId" TEXT;
