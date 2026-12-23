import { DomainError } from "@/lib/api/domain-error";
import { enforceRateLimit } from "@/lib/auth/rate-limit";
import { logger } from "@/lib/logger";
import { isFeatureEnabled } from "@/lib/ops/flags";

/**
 * SS-001 / SEC-016: abuse controls for public self-serve signup.
 * - per-IP limit (on top of the per-email/slug limit the routes already have)
 * - disposable e-mail domains refused (built-in list + SIGNUP_BLOCKED_EMAIL_DOMAINS)
 * - Cloudflare Turnstile captcha when TURNSTILE_SECRET_KEY is set (D-30)
 * - daily cap on new workspaces (SIGNUP_DAILY_CAP, default 50)
 */
export const SIGNUP_IP_PRESET = { name: "signup-ip", limit: 10, windowSeconds: 60 * 60 } as const;

const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "sharklasers.com", "10minutemail.com", "10minutemail.net",
  "tempmail.com", "temp-mail.org", "temp-mail.io", "throwawaymail.com", "yopmail.com", "yopmail.net", "getnada.com",
  "nada.email", "dispostable.com", "maildrop.cc", "trashmail.com", "trashmail.de", "fakeinbox.com", "mintemail.com",
  "mohmal.com", "emailondeck.com", "tempinbox.com", "spamgourmet.com", "mailnesia.com", "mailcatch.com", "moakt.com",
  "tempr.email", "discard.email", "burnermail.io", "inboxkitten.com", "1secmail.com", "1secmail.net", "emailfake.com",
  "tmpmail.org", "tmpmail.net", "mail.tm", "linshiyouxiang.net", "spam4.me", "grr.la", "anonaddy.me",
]);

function blockedDomains(): Set<string> {
  const extra = (process.env.SIGNUP_BLOCKED_EMAIL_DOMAINS ?? "").split(/[\s,]+/).map((d) => d.trim().toLowerCase()).filter(Boolean);
  return extra.length ? new Set([...DISPOSABLE, ...extra]) : DISPOSABLE;
}

export function isDisposableEmail(email: string): boolean {
  const domain = email.split("@")[1]?.toLowerCase().trim();
  if (!domain) return true;
  const set = blockedDomains();
  // match the domain or any parent (sub.mailinator.com)
  const parts = domain.split(".");
  for (let i = 0; i < parts.length - 1; i++) if (set.has(parts.slice(i).join("."))) return true;
  return false;
}

export function captchaEnabled(): boolean {
  return !!process.env.TURNSTILE_SECRET_KEY;
}

export async function verifyCaptcha(token: string | undefined, ip: string | null, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (!token) return false;
  try {
    const form = new URLSearchParams({ secret, response: token });
    if (ip) form.set("remoteip", ip);
    const res = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(8000),
    });
    const json = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (!json.success) logger.info({ codes: json["error-codes"] }, "captcha_failed");
    return !!json.success;
  } catch (err) {
    // Fail closed: a broken captcha provider must not open signup to bots.
    logger.warn({ err }, "captcha_verify_error");
    return false;
  }
}

export async function assertSignupAllowed(input: { email: string; ip: string | null; captchaToken?: string }) {
  // CON-011: console kill switch for self-serve sign-ups.
  if (!(await isFeatureEnabled(null, "signups"))) {
    throw new DomainError(503, "signup_paused", "Sign-ups are paused for a moment. Please try again later or contact us.");
  }
  await enforceRateLimit(SIGNUP_IP_PRESET, [input.ip ?? "anon"]);
  if (isDisposableEmail(input.email)) {
    throw new DomainError(400, "email_not_allowed", "Please use a work or personal e-mail address, not a temporary one.");
  }
  if (!(await verifyCaptcha(input.captchaToken, input.ip))) {
    throw new DomainError(400, "captcha_failed", "Please complete the security check and try again.");
  }
}

export function signupDailyCap(): number {
  const n = Number(process.env.SIGNUP_DAILY_CAP ?? 50);
  return Number.isInteger(n) && n > 0 ? n : 50;
}
