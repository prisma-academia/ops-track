-- Q4 follow-up (CON-012): archives answering data subject "copy of my data" requests. Additive.
-- CreateTable
CREATE TABLE "dsr_exports" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "objectKey" TEXT,
    "content" BYTEA,
    "sizeBytes" INTEGER,
    "manifest" JSONB,
    "error" TEXT,
    "requestedById" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "downloadCount" INTEGER NOT NULL DEFAULT 0,
    "lastDownloadedAt" TIMESTAMP(3),

    CONSTRAINT "dsr_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "dsr_exports_requestId_requestedAt_idx" ON "dsr_exports"("requestId", "requestedAt");

-- CreateIndex
CREATE INDEX "dsr_exports_status_requestedAt_idx" ON "dsr_exports"("status", "requestedAt");

-- AddForeignKey
ALTER TABLE "dsr_exports" ADD CONSTRAINT "dsr_exports_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "data_subject_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

