import { DomainError } from "@/lib/api/domain-error";
import { phoneVerificationsRepo, tenantScope } from "@/lib/db/repositories";
import { termiiClient, toTermiiNumber, TermiiError, type TermiiClient } from "./termii";

/**
 * SS-002 (phone OTP, first step): a staff member confirms the mobile number
 * on their profile with a one-time code. Termii makes, texts and checks the
 * code (send token / verify token, channel TERMII_OTP_CHANNEL, "dnd" by
 * default so DND numbers get it); only Termii's pin id is stored. A confirmed
 * number is what SMS and WhatsApp notices can trust, and what phone sign-in
 * will build on. Changing the number clears the confirmation.
 *
 * Limits: 3 codes per person per 10 minutes, a code lives 10 minutes, 5 tries.
 * With TERMII_API_KEY blank the client only logs (development); in
 * development the code is then 000000, anywhere else the request is refused.
 */

const TTL_MINUTES = 10;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 3;
const MAX_TRIES = 5;

/** "2348031234567" → "+234 803 *** 4567" for the screen and the audit log. */
export function maskPhone(n: string): string {
  return n.length >= 8 ? `+${n.slice(0, 3)} ${n.slice(3, 6)} *** ${n.slice(-4)}` : "***";
}

function client(override?: TermiiClient): TermiiClient {
  const c = override ?? termiiClient();
  if (!c.configured && process.env.NODE_ENV !== "development") {
    throw new DomainError(503, "phone_otp_unavailable", "Text-message codes are not set up on this server yet.");
  }
  return c;
}

export async function startPhoneVerification(userId: string, deps: { client?: TermiiClient; workspaceName?: string } = {}) {
  const repo = phoneVerificationsRepo(tenantScope());
  const user = await repo.userPhone(userId);
  if (!user) throw new DomainError(404, "not_found", "User not found.");
  const to = toTermiiNumber(user.phone);
  if (!to) throw new DomainError(400, "phone_invalid", user.phone ? "That mobile number can't receive codes. Use a Nigerian mobile number like 0803 123 4567." : "Add a mobile number to your profile first.");
  if ((await repo.countSince(userId, new Date(Date.now() - WINDOW_MS))) >= MAX_PER_WINDOW) {
    throw new DomainError(429, "rate_limited", "Too many codes asked for. Wait 10 minutes and try again.");
  }
  const termii = client(deps.client);
  const brand = (deps.workspaceName ?? "OpsTrack").slice(0, 40);
  let token;
  try {
    token = await termii.sendToken({ to, text: `Your ${brand} code is < 1234 >. It expires in ${TTL_MINUTES} minutes. Do not share it.`, ttlMinutes: TTL_MINUTES, pinLength: 6, attempts: MAX_TRIES });
  } catch (err) {
    if (err instanceof TermiiError) throw new DomainError(503, "sms_provider_error", "The code could not be sent. Try again in a few minutes.");
    throw err;
  }
  const row = await repo.create({ userId, phone: to, pinId: token.pinId, channel: termii.otpChannel, expiresAt: new Date(Date.now() + TTL_MINUTES * 60_000) });
  return { verificationId: row.id, sentTo: maskPhone(to), expiresAt: row.expiresAt, dryRun: token.dryRun };
}

export async function confirmPhoneVerification(userId: string, verificationId: string, pin: string, deps: { client?: TermiiClient; now?: Date } = {}) {
  const now = deps.now ?? new Date();
  const repo = phoneVerificationsRepo(tenantScope());
  const row = await repo.find(verificationId, userId);
  if (!row) throw new DomainError(404, "not_found", "That code request was not found. Ask for a new code.");
  if (row.verifiedAt) throw new DomainError(409, "phone_otp_used", "That code was already used.");
  if (row.expiresAt <= now) throw new DomainError(410, "phone_otp_expired", "That code has expired. Ask for a new one.");
  if (row.attempts >= MAX_TRIES) throw new DomainError(429, "rate_limited", "Too many wrong codes. Ask for a new one.");
  const user = await repo.userPhone(userId);
  if (!user?.phone || toTermiiNumber(user.phone) !== row.phone) throw new DomainError(409, "phone_changed", "Your mobile number changed since the code was sent. Ask for a new code.");
  await repo.addAttempt(row.id);
  let ok: boolean;
  try {
    ok = await client(deps.client).verifyToken(row.pinId, pin);
  } catch {
    throw new DomainError(503, "sms_provider_error", "The code could not be checked. Try again in a few minutes.");
  }
  if (!ok) throw new DomainError(400, "phone_otp_invalid", "That code is not right.");
  if (!(await repo.markVerified(row.id, userId, user.phone, now))) throw new DomainError(409, "phone_changed", "Your mobile number changed since the code was sent. Ask for a new code.");
  return { verified: true as const, phone: maskPhone(row.phone), verifiedAt: now };
}
