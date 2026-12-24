import crypto from "node:crypto";

/**
 * BIL-001: Yusr webhook signature verification (docs.yusr.ng/webhooks).
 * X-Yusr-Signature: v1=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>,
 * possibly several comma-separated values; 300 s replay tolerance; constant
 * time comparison. Always pass the raw request body.
 */
export const YUSR_TOLERANCE_SECONDS = 300;

export function verifyYusrWebhook(
  rawBody: string | Buffer,
  signatureHeader: string | null | undefined,
  timestampHeader: string | null | undefined,
  secret: string,
  tolerance = YUSR_TOLERANCE_SECONDS,
  now = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret || !signatureHeader || !timestampHeader) return false;
  const timestamp = timestampHeader.trim();
  if (!/^\d+$/.test(timestamp)) return false;
  if (tolerance > 0 && Math.abs(now - Number(timestamp)) > tolerance) return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`, "utf8"), Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, "utf8")]))
    .digest();
  let valid = false;
  for (const part of signatureHeader.split(",")) {
    const value = part.trim();
    if (!value.startsWith("v1=")) continue;
    const hex = value.slice(3).trim().toLowerCase();
    if (!/^[0-9a-f]+$/.test(hex)) continue;
    const candidate = Buffer.from(hex, "hex");
    if (candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected)) valid = true;
  }
  return valid;
}

export type YusrEventType =
  | "transaction.paid"
  | "transaction.underpaid"
  | "transaction.overpaid"
  | "transaction.expired"
  | "transaction.late_payment"
  | "transaction.reversed"
  | "transaction.cancelled"
  | "settlement.completed";

export type YusrEvent = {
  id: string;
  type: YusrEventType | string;
  created_at: string;
  mode: "test" | "live";
  data: { transaction?: import("./client").YusrTransaction; settlement?: Record<string, unknown> };
};

/** Live or test, from the platform's Yusr secret key (undefined when unset). */
export function yusrModeFromEnv(key: string | undefined = process.env.YUSR_SECRET_KEY): "live" | "test" | undefined {
  if (!key) return undefined;
  return key.startsWith("sk_live_") ? "live" : "test";
}
