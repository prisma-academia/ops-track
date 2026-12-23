import crypto from "node:crypto";

/**
 * ARCH-014: webhook signatures (Stripe-style, so receivers can reuse what
 * they know). Pure.
 *
 *   OpsTrack-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>[,v1=<…>]
 *
 * A second `v1` is present while a rotated-out secret is still valid, so the
 * receiver can switch secrets without dropping events. Receivers must compare
 * in constant time and refuse timestamps older than their tolerance (300 s
 * recommended) to stop replays.
 */
export const SIGNATURE_HEADER = "OpsTrack-Signature";
export const DEFAULT_TOLERANCE_SECONDS = 300;

export function generateSecret(): string {
  return `whsec_${crypto.randomBytes(32).toString("base64url")}`;
}

export function secretHint(secret: string): string {
  return secret.slice(-4);
}

export function signPayload(secret: string, timestamp: number, body: string): string {
  return crypto.createHmac("sha256", secret).update(`${timestamp}.${body}`, "utf8").digest("hex");
}

/** Header value for `body`, signed with every secret given (current first). */
export function signatureHeader(secrets: readonly string[], body: string, now = new Date()): { header: string; timestamp: number } {
  const timestamp = Math.floor(now.getTime() / 1000);
  const parts = [`t=${timestamp}`, ...secrets.map((s) => `v1=${signPayload(s, timestamp, body)}`)];
  return { header: parts.join(","), timestamp };
}

export type VerifyResult = { ok: true; timestamp: number } | { ok: false; reason: "malformed" | "stale" | "mismatch" };

/** Receiver-side check (documented for partners; also used by tests). */
export function verifySignature(secret: string, header: string | null | undefined, body: string, opts: { toleranceSeconds?: number; now?: Date } = {}): VerifyResult {
  if (!header) return { ok: false, reason: "malformed" };
  let timestamp: number | null = null;
  const candidates: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.trim().split("=", 2);
    if (k === "t" && v && /^\d{1,12}$/.test(v)) timestamp = Number(v);
    else if (k === "v1" && v && /^[0-9a-f]{64}$/.test(v)) candidates.push(v);
  }
  if (timestamp === null || !candidates.length) return { ok: false, reason: "malformed" };
  const tolerance = opts.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  const nowSec = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  if (Math.abs(nowSec - timestamp) > tolerance) return { ok: false, reason: "stale" };
  const expected = Buffer.from(signPayload(secret, timestamp, body), "hex");
  const match = candidates.some((c) => {
    const got = Buffer.from(c, "hex");
    return got.length === expected.length && crypto.timingSafeEqual(got, expected);
  });
  return match ? { ok: true, timestamp } : { ok: false, reason: "mismatch" };
}
