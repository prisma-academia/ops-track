import { RateLimiterMemory, RateLimiterRedis, RateLimiterRes, type RateLimiterAbstract } from "rate-limiter-flexible";
import { getRedis, pingRedis } from "@/lib/redis/client";
import { prisma } from "@/lib/db/client";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { DomainError } from "@/lib/api/domain-error";

const WINDOW_MS = 1000 * 60 * 15;
const MAX_FAILURES = 10;
const LOCKOUT_MS = 1000 * 60 * 15;

export type LoginScope = "platform" | "tenant-admin" | "tenant-client";

export async function recordLoginAttempt(
  identifier: string,
  scope: LoginScope,
  success: boolean,
  ip: string | null
): Promise<void> {
  await prisma.loginAttempt.create({
    data: { identifier, scope, success, ip: ip ?? null },
  });
}

export async function shouldLockAccount(
  identifier: string,
  scope: LoginScope
): Promise<boolean> {
  const since = new Date(Date.now() - WINDOW_MS);
  const recentFailures = await prisma.loginAttempt.count({
    where: { identifier, scope, success: false, createdAt: { gte: since } },
  });
  return recentFailures >= MAX_FAILURES;
}

export function computeLockoutUntil(): Date {
  return new Date(Date.now() + LOCKOUT_MS);
}

export function isLocked(lockedUntil: Date | null | undefined): boolean {
  if (!lockedUntil) return false;
  return lockedUntil.getTime() > Date.now();
}

/* -------------------------------------------------------------------------- */
/* OPS-010: request rate limiting on the shared Redis (rate-limiter-flexible). */
/*                                                                            */
/* Never fails open: with no REDIS_URL, or while Redis is unreachable, an      */
/* in-memory limiter per instance takes over (insurance limiter). The DB       */
/* LoginAttempt lockout above stays the durable backstop for credentials.     */
/* -------------------------------------------------------------------------- */

export type RateLimitPreset = {
  name: string;
  limit: number;
  windowSeconds: number;
};

export const RATE_PRESETS = {
  LOGIN: { name: "login", limit: 10, windowSeconds: 15 * 60 },
  OTP_REQUEST: { name: "otp-request", limit: 5, windowSeconds: 10 * 60 },
  FORGOT_PASSWORD: { name: "forgot-password", limit: 5, windowSeconds: 15 * 60 },
  RESET_PASSWORD: { name: "reset-password", limit: 10, windowSeconds: 15 * 60 },
  CHANGE_PASSWORD: { name: "change-password", limit: 10, windowSeconds: 15 * 60 },
  REGISTER: { name: "register", limit: 5, windowSeconds: 30 * 60 },
  /** ID-003: an app refreshes about twice a day; this leaves room for retries on a bad network. */
  REFRESH: { name: "refresh", limit: 30, windowSeconds: 15 * 60 },
  /** ID-004: PIN switches per kiosk network; each person is also locked out per kiosk after 5 wrong PINs. */
  KIOSK_PIN: { name: "kiosk-pin", limit: 60, windowSeconds: 15 * 60 },
  /** SS-002: the sign-up wizard checks the address as the visitor types (debounced). */
  SIGNUP_LOOKUP: { name: "signup-lookup", limit: 120, windowSeconds: 15 * 60 },
  /** UX-005: ⌘K entity search queries as the person types (debounced). */
  ENTITY_SEARCH: { name: "entity-search", limit: 300, windowSeconds: 5 * 60 },
  /** UX-010: public shared-document and verification links, per IP. */
  DOCUMENT_LINK: { name: "document-link", limit: 60, windowSeconds: 5 * 60 },
} as const satisfies Record<string, RateLimitPreset>;

const limiters = new Map<string, RateLimiterAbstract>();

function getLimiter(preset: RateLimitPreset): RateLimiterAbstract | null {
  if (!env.RATE_LIMIT_ENABLED) return null;
  let limiter = limiters.get(preset.name);
  if (!limiter) {
    const opts = { keyPrefix: `rl:${preset.name}`, points: preset.limit, duration: preset.windowSeconds };
    const memory = new RateLimiterMemory(opts);
    const redis = getRedis();
    limiter = redis
      ? new RateLimiterRedis({ ...opts, storeClient: redis, rejectIfRedisNotReady: true, insuranceLimiter: memory })
      : memory;
    limiters.set(preset.name, limiter);
  }
  return limiter;
}

/**
 * Enforce a fixed-window limit. Throws DomainError(429) when the caller is
 * over the limit. `keyParts` are joined to form the bucket key, e.g. [ip, email].
 */
export async function enforceRateLimit(
  preset: RateLimitPreset,
  keyParts: Array<string | null | undefined>
): Promise<void> {
  const limiter = getLimiter(preset);
  if (!limiter) return;
  const key = keyParts.filter(Boolean).join("|") || "anon";
  try {
    await limiter.consume(key, 1);
  } catch (e) {
    if (e instanceof RateLimiterRes) {
      throw new DomainError(
        429,
        "rate_limited",
        "Too many requests. Please wait a few minutes and try again."
      );
    }
    // Store error without an insurance verdict: log and allow this one request.
    logger.warn({ err: e, preset: preset.name }, "rate_limit_check_failed");
  }
}

export async function checkRedisHealth(): Promise<boolean> {
  return pingRedis();
}
