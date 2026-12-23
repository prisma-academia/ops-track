-- CON-003: staff notes on the tenant 360 timeline. DM-004: what a party merge moved, so it can be undone. Additive only.
-- AlterTable
ALTER TABLE "parties" ADD COLUMN     "mergeFilledFields" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "mergeMovedRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "platform_notes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'NOTE',
    "body" TEXT NOT NULL,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "editedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "deletedById" TEXT,

    CONSTRAINT "platform_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "platform_notes_tenantId_createdAt_idx" ON "platform_notes"("tenantId", "createdAt");
