-- DM-013: lookup + purge indexes for auth tables (sessions by user/tenant,
-- reset tokens by user, expiry/created columns used by the retention job).
-- Small tables; plain CREATE INDEX (brief write lock) is acceptable.

-- DropIndex
DROP INDEX "Session_userId_idx";

-- CreateIndex
CREATE INDEX "PasswordResetToken_userType_userId_idx" ON "PasswordResetToken"("userType", "userId");

-- CreateIndex
CREATE INDEX "PendingClientRegistration_expiresAt_idx" ON "PendingClientRegistration"("expiresAt");

-- CreateIndex
CREATE INDEX "OtpRequest_expiresAt_idx" ON "OtpRequest"("expiresAt");

-- CreateIndex
CREATE INDEX "Session_userId_userType_idx" ON "Session"("userId", "userType");

-- CreateIndex
CREATE INDEX "Session_tenantId_idx" ON "Session"("tenantId");

-- CreateIndex
CREATE INDEX "LoginAttempt_createdAt_idx" ON "LoginAttempt"("createdAt");

