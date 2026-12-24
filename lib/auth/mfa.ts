import crypto from "node:crypto";
import QRCode from "qrcode";
import { prisma } from "@/lib/db/client";
import { records } from "@/lib/db/repositories/records";
import { DomainError } from "@/lib/api/errors";
import { open, seal } from "@/lib/crypto/secret-box";
import { matchTotp, newTotpSecret, otpauthUri } from "./totp";

/**
 * ID-005: authenticator-app (TOTP) MFA, recovery codes, and step-up for
 * sensitive actions. Console staff (platform context) and, optionally,
 * workspace staff (tenant context). A bare user id means a console account,
 * so existing console callers are unchanged; workspace staff pass
 * `{ type: "TENANT", id }`.
 */
export const STEP_UP_MS = 10 * 60_000;
const RECOVERY_CODES = 10;

export type MfaSubject = string | { type: "PLATFORM" | "TENANT"; id: string };
const subject = (who: MfaSubject) => (typeof who === "string" ? { type: "PLATFORM" as const, id: who } : who);

type MfaFields = { mfaSecretEnc?: string | null; mfaEnabledAt?: Date | null; mfaLastStep?: number | null; mfaRecoveryHashes?: string[] };
type MfaRow = { email: string; mfaSecretEnc: string | null; mfaEnabledAt: Date | null; mfaLastStep: number | null; mfaRecoveryHashes: string[] };

const mfaSelect = { email: true, mfaSecretEnc: true, mfaEnabledAt: true, mfaLastStep: true, mfaRecoveryHashes: true } as const;

async function read(who: MfaSubject): Promise<MfaRow> {
  const s = subject(who);
  const u = s.type === "PLATFORM"
    ? await prisma.platformUser.findUnique({ where: { id: s.id }, select: mfaSelect })
    : await records.tenantUser(s.id, mfaSelect);
  if (!u) throw new DomainError(404, "not_found", "User not found.");
  return u;
}

async function write(who: MfaSubject, data: MfaFields) {
  const s = subject(who);
  if (s.type === "PLATFORM") await prisma.platformUser.update({ where: { id: s.id }, data });
  else await prisma.tenantUser.update({ where: { id: s.id }, data });
}

/** Conditional update; returns how many rows matched (0 or 1). */
async function writeIf(who: MfaSubject, where: { OR?: Array<{ mfaLastStep: null } | { mfaLastStep: { lt: number } }>; mfaRecoveryHashes?: { has: string } }, data: MfaFields) {
  const s = subject(who);
  const r = s.type === "PLATFORM"
    ? await prisma.platformUser.updateMany({ where: { id: s.id, ...where }, data })
    : await prisma.tenantUser.updateMany({ where: { id: s.id, ...where }, data });
  return r.count;
}

const normaliseRecovery = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, "");
export const hashRecovery = (code: string) =>
  crypto.createHash("sha256").update(`opstrack-recovery:${normaliseRecovery(code)}`).digest("hex");
function newRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODES }, () => {
    const raw = crypto.randomBytes(5).toString("hex"); // 10 hex chars
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

/** Is two-step sign-in on for this account, and how many recovery codes are left? */
export async function mfaStatus(who: MfaSubject) {
  const u = await read(who);
  return { enabledAt: u.mfaEnabledAt, recoveryLeft: u.mfaEnabledAt ? u.mfaRecoveryHashes.length : 0 };
}

/** Start (or restart) enrolment: a new seed, not live until confirmed with a code. */
export async function startMfaSetup(who: MfaSubject) {
  const u = await read(who);
  if (u.mfaEnabledAt) throw new DomainError(409, "mfa_already_enabled", "Two-step sign-in is already on.");
  const secret = newTotpSecret();
  await write(who, { mfaSecretEnc: seal(secret), mfaLastStep: null });
  const uri = otpauthUri(secret, u.email);
  return { secret, uri, qrDataUrl: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) };
}

/** Confirm enrolment with a first code; returns recovery codes (shown once). */
export async function confirmMfaSetup(who: MfaSubject, code: string, sessionId: string, now = new Date()) {
  const u = await read(who);
  if (u.mfaEnabledAt) throw new DomainError(409, "mfa_already_enabled", "Two-step sign-in is already on.");
  if (!u.mfaSecretEnc) throw new DomainError(409, "mfa_not_started", "Start setup first.");
  const step = matchTotp(open(u.mfaSecretEnc), code, now);
  if (step === null) throw new DomainError(401, "mfa_invalid", "That code did not match. Check your phone's clock and try the newest code.");
  const recoveryCodes = newRecoveryCodes();
  await write(who, { mfaEnabledAt: now, mfaLastStep: step, mfaRecoveryHashes: recoveryCodes.map(hashRecovery) });
  await prisma.session.updateMany({ where: { id: sessionId }, data: { mfaAt: now } });
  return { recoveryCodes };
}

/**
 * Check an authenticator code or a recovery code. A TOTP step is claimed
 * atomically (no replay, even in parallel); a recovery code is single-use.
 */
export async function checkMfa(who: MfaSubject, input: { code?: string; recoveryCode?: string }, now = new Date()) {
  const u = await read(who);
  if (!u.mfaEnabledAt || !u.mfaSecretEnc) throw new DomainError(409, "mfa_not_enabled", "Two-step sign-in is not on for this account.");
  if (input.code) {
    const step = matchTotp(open(u.mfaSecretEnc), input.code, now, u.mfaLastStep);
    if (step === null) return null;
    const claimed = await writeIf(who, { OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: step } }] }, { mfaLastStep: step });
    return claimed === 1 ? ("totp" as const) : null;
  }
  if (input.recoveryCode) {
    const h = hashRecovery(input.recoveryCode);
    if (!u.mfaRecoveryHashes.includes(h)) return null;
    const used = await writeIf(who, { mfaRecoveryHashes: { has: h } }, { mfaRecoveryHashes: u.mfaRecoveryHashes.filter((x) => x !== h) });
    return used === 1 ? ("recovery" as const) : null;
  }
  return null;
}

export async function disableMfa(who: MfaSubject) {
  await write(who, { mfaSecretEnc: null, mfaEnabledAt: null, mfaLastStep: null, mfaRecoveryHashes: [] });
}

/**
 * Step-up: staff with MFA on must have entered a code on this session within
 * the last 10 minutes before a sensitive action. Staff without MFA pass (the
 * enrolment policy is an open decision, D-42).
 */
export async function requireStepUp(who: MfaSubject, session: { mfaAt: Date | null } | null, now = new Date()) {
  const u = await read(who);
  if (!u.mfaEnabledAt) return;
  if (session?.mfaAt && now.getTime() - session.mfaAt.getTime() <= STEP_UP_MS) return;
  throw new DomainError(403, "step_up_required", "Confirm it's you: enter a code from your authenticator app.");
}

/**
 * ID-005: the owner resets a workspace staff member's authenticator (lost
 * phone). Refuses yourself and people without it on. The caller signs them out
 * (cutAccess) and writes the audit row. Tenant context.
 */
export async function resetTenantMfa(actor: { tenantId: string; userId: string }, targetId: string) {
  const user = await prisma.tenantUser.findFirst({ where: { id: targetId, tenantId: actor.tenantId }, select: { id: true, mfaEnabledAt: true } });
  if (!user) throw new DomainError(404, "not_found", "User not found.");
  if (user.id === actor.userId) throw new DomainError(409, "self_forbidden", "Use your own profile to change your authenticator.");
  if (!user.mfaEnabledAt) throw new DomainError(409, "mfa_not_enabled", "Two-step sign-in is not on for this person.");
  await disableMfa({ type: "TENANT", id: user.id });
  return user.id;
}
