import crypto from "node:crypto";
import QRCode from "qrcode";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/errors";
import { open, seal } from "@/lib/crypto/secret-box";
import { matchTotp, newTotpSecret, otpauthUri } from "./totp";

/**
 * ID-005: authenticator-app (TOTP) MFA for platform staff, recovery codes,
 * and step-up for sensitive console actions. Platform context.
 */
export const STEP_UP_MS = 10 * 60_000;
const RECOVERY_CODES = 10;
const withSecrets = { mfaSecretEnc: false, mfaRecoveryHashes: false } as const;

const normaliseRecovery = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, "");
export const hashRecovery = (code: string) =>
  crypto.createHash("sha256").update(`opstrack-recovery:${normaliseRecovery(code)}`).digest("hex");
function newRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODES }, () => {
    const raw = crypto.randomBytes(5).toString("hex"); // 10 hex chars
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

async function staff(userId: string) {
  const u = await prisma.platformUser.findUnique({ where: { id: userId }, omit: withSecrets });
  if (!u) throw new DomainError(404, "not_found", "User not found.");
  return u;
}

/** Start (or restart) enrolment: a new seed, not live until confirmed with a code. */
export async function startMfaSetup(userId: string) {
  const u = await staff(userId);
  if (u.mfaEnabledAt) throw new DomainError(409, "mfa_already_enabled", "Two-step sign-in is already on.");
  const secret = newTotpSecret();
  await prisma.platformUser.update({ where: { id: userId }, data: { mfaSecretEnc: seal(secret), mfaLastStep: null } });
  const uri = otpauthUri(secret, u.email);
  return { secret, uri, qrDataUrl: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) };
}

/** Confirm enrolment with a first code; returns recovery codes (shown once). */
export async function confirmMfaSetup(userId: string, code: string, sessionId: string, now = new Date()) {
  const u = await staff(userId);
  if (u.mfaEnabledAt) throw new DomainError(409, "mfa_already_enabled", "Two-step sign-in is already on.");
  if (!u.mfaSecretEnc) throw new DomainError(409, "mfa_not_started", "Start setup first.");
  const step = matchTotp(open(u.mfaSecretEnc), code, now);
  if (step === null) throw new DomainError(401, "mfa_invalid", "That code did not match. Check your phone's clock and try the newest code.");
  const recoveryCodes = newRecoveryCodes();
  await prisma.platformUser.update({
    where: { id: userId },
    data: { mfaEnabledAt: now, mfaLastStep: step, mfaRecoveryHashes: recoveryCodes.map(hashRecovery) },
  });
  await prisma.session.updateMany({ where: { id: sessionId }, data: { mfaAt: now } });
  return { recoveryCodes };
}

/**
 * Check an authenticator code or a recovery code. A TOTP step is claimed
 * atomically (no replay, even in parallel); a recovery code is single-use.
 */
export async function checkMfa(userId: string, input: { code?: string; recoveryCode?: string }, now = new Date()) {
  const u = await staff(userId);
  if (!u.mfaEnabledAt || !u.mfaSecretEnc) throw new DomainError(409, "mfa_not_enabled", "Two-step sign-in is not on for this account.");
  if (input.code) {
    const step = matchTotp(open(u.mfaSecretEnc), input.code, now, u.mfaLastStep);
    if (step === null) return null;
    const claimed = await prisma.platformUser.updateMany({
      where: { id: userId, OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: step } }] },
      data: { mfaLastStep: step },
    });
    return claimed.count === 1 ? ("totp" as const) : null;
  }
  if (input.recoveryCode) {
    const h = hashRecovery(input.recoveryCode);
    if (!u.mfaRecoveryHashes.includes(h)) return null;
    const used = await prisma.platformUser.updateMany({
      where: { id: userId, mfaRecoveryHashes: { has: h } },
      data: { mfaRecoveryHashes: u.mfaRecoveryHashes.filter((x) => x !== h) },
    });
    return used.count === 1 ? ("recovery" as const) : null;
  }
  return null;
}

export async function disableMfa(userId: string) {
  await prisma.platformUser.update({
    where: { id: userId },
    data: { mfaSecretEnc: null, mfaEnabledAt: null, mfaLastStep: null, mfaRecoveryHashes: [] },
  });
}

/**
 * Step-up: staff with MFA on must have entered a code on this session within
 * the last 10 minutes before a sensitive action. Staff without MFA pass (the
 * enrolment policy is an open decision, D-42).
 */
export async function requireStepUp(userId: string, session: { mfaAt: Date | null } | null, now = new Date()) {
  const u = await prisma.platformUser.findUnique({ where: { id: userId }, select: { mfaEnabledAt: true } });
  if (!u?.mfaEnabledAt) return;
  if (session?.mfaAt && now.getTime() - session.mfaAt.getTime() <= STEP_UP_MS) return;
  throw new DomainError(403, "step_up_required", "Confirm it's you: enter a code from your authenticator app.");
}
