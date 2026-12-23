import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { purgeSyncRows } from "@/lib/sync/retention";

/**
 * DM-013 / `10` §4: daily purge of short-lived auth and signup data.
 * Financial records, audit logs and operational data are never touched here.
 * Run in platform context (the cron route binds it).
 */
export type RetentionConfig = {
  sessionDays: number; // after expiry or revocation
  otpDays: number; // after expiry
  resetTokenDays: number; // after expiry
  loginAttemptDays: number; // after the attempt
  pendingRegistrationDays: number; // after expiry
  webhookEventDays: number | null; // processed provider events; null = keep
};

export const DEFAULT_RETENTION: RetentionConfig = {
  sessionDays: 30,
  otpDays: 30,
  resetTokenDays: 30,
  loginAttemptDays: 90,
  pendingRegistrationDays: 7,
  webhookEventDays: null,
};

const DAY = 86_400_000;
const before = (now: Date, days: number) => new Date(now.getTime() - days * DAY);

export async function purgeExpired(now = new Date(), cfg: RetentionConfig = DEFAULT_RETENTION) {
  const [sessions, otps, resets, attempts, pending] = await Promise.all([
    prisma.session.deleteMany({
      where: { OR: [{ expiresAt: { lt: before(now, cfg.sessionDays) } }, { revokedAt: { lt: before(now, cfg.sessionDays) } }] },
    }),
    prisma.otpRequest.deleteMany({ where: { expiresAt: { lt: before(now, cfg.otpDays) } } }),
    prisma.passwordResetToken.deleteMany({ where: { expiresAt: { lt: before(now, cfg.resetTokenDays) } } }),
    prisma.loginAttempt.deleteMany({ where: { createdAt: { lt: before(now, cfg.loginAttemptDays) } } }),
    prisma.pendingClientRegistration.deleteMany({ where: { expiresAt: { lt: before(now, cfg.pendingRegistrationDays) } } }),
  ]);
  const webhookEvents =
    cfg.webhookEventDays === null
      ? 0
      : (await prisma.webhookEvent.deleteMany({ where: { processedAt: { lt: before(now, cfg.webhookEventDays) }, lastError: null } })).count;
  const idempotency = (await prisma.idempotencyRecord.deleteMany({ where: { expiresAt: { lt: now } } })).count;
  // DOM-005: hand-off codes live 60 s; keep a day for the audit trail.
  const handoffCodes = (await prisma.handoffCode.deleteMany({ where: { expiresAt: { lt: before(now, 1) } } })).count;
  // DM-011: resolved integrity findings are kept 180 days.
  const integrityFindings = (await prisma.integrityFinding.deleteMany({ where: { resolvedAt: { lt: before(now, 180) } } })).count;
  // ARCH-009: finished offline commands 30 days, the change log 14 days.
  const sync = await purgeSyncRows(now);
  const report = {
    idempotencyRecords: idempotency,
    handoffCodes,
    integrityFindings,
    syncCommands: sync.syncCommands,
    syncChanges: sync.syncChanges,
    sessions: sessions.count,
    otpRequests: otps.count,
    passwordResetTokens: resets.count,
    loginAttempts: attempts.count,
    pendingClientRegistrations: pending.count,
    webhookEvents,
  };
  logger.info({ report }, "retention_purge");
  return report;
}
