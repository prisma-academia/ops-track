-- DOM-005 / SS-003: single-use cross-host sign-in codes (hashed, 60 s).
-- CreateTable
CREATE TABLE "handoff_codes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userType" "SessionUserType" NOT NULL,
    "uaHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "handoff_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "handoff_codes_expiresAt_idx" ON "handoff_codes"("expiresAt");

