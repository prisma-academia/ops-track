-- OPS-008: restore drill records (backup restore drills with measured RTO)
-- CreateTable
CREATE TABLE "restore_drills" (
    "id" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "backupKey" TEXT NOT NULL,
    "backupTakenAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3) NOT NULL,
    "rtoMinutes" INTEGER NOT NULL,
    "migrateStatusOk" BOOLEAN NOT NULL,
    "smokeOk" BOOLEAN NOT NULL,
    "rowCountsOk" BOOLEAN NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "notes" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "restore_drills_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "restore_drills_startedAt_idx" ON "restore_drills"("startedAt");

