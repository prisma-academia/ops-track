import { timingSafeEqual } from "node:crypto";

/**
 * NOT-004: SMS goes through an adapter, like WhatsApp (lib/comms/whatsapp.ts).
 * The first implementation talks to Termii (a Nigerian SMS gateway with
 * delivery reports); another provider plugs in by adding a second
 * `SmsAdapter` and choosing it in `smsAdapter()`. Nothing else knows which
 * one is in use.
 *
 * Config (all optional; without them SMS deliveries are SKIPPED with a reason):
 *   SMS_PROVIDER       "termii" (the only one today)
 *   TERMII_API_KEY     the account's API key
 *   TERMII_SENDER_ID   the approved sender id (3 to 11 characters)
 *   TERMII_BASE_URL    optional, defaults to the provider's public API
 *   SMS_WEBHOOK_TOKEN  shared token the delivery-report webhook must present
 */

export type SmsSendResult = { providerMessageId: string | null };
export type SmsReceipt = { providerMessageId: string; status: "DELIVERED" | "FAILED"; at: Date };

export interface SmsAdapter {
  readonly name: string;
  sendText(to: string, text: string): Promise<SmsSendResult>;
}

export class SmsSendError extends Error {
  constructor(
    message: string,
    /** false = retrying will not help (bad number, rejected by the provider). */
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "SmsSendError";
  }
}

/** Longest text we send: three concatenated parts of plain GSM text. */
export const SMS_MAX_CHARS = 459;

/** One SMS text from a title and body, cut on a word boundary to fit `SMS_MAX_CHARS`. */
export function smsText(title: string, body: string, max = SMS_MAX_CHARS): string {
  const full = [title.trim(), body.trim()].filter(Boolean).join(": ");
  if (full.length <= max) return full;
  const cut = full.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

const DEFAULT_TERMII_URL = "https://api.ng.termii.com";

export class TermiiAdapter implements SmsAdapter {
  readonly name = "termii";
  constructor(
    private readonly apiKey: string,
    private readonly senderId: string,
    private readonly baseUrl: string = DEFAULT_TERMII_URL,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async sendText(to: string, text: string): Promise<SmsSendResult> {
    const url = `${this.baseUrl.replace(/\/+$/, "")}/api/sms/send`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to, from: this.senderId, sms: text, type: "plain", channel: "generic", api_key: this.apiKey }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new SmsSendError(`SMS provider unreachable: ${err instanceof Error ? err.message : "network error"}`, true);
    }
    const body = (await res.json().catch(() => null)) as { message_id?: unknown; message?: unknown } | null;
    if (!res.ok) {
      const detail = typeof body?.message === "string" ? body.message.slice(0, 200) : "";
      const retryable = res.status >= 500 || res.status === 429 || res.status === 408;
      throw new SmsSendError(`SMS provider refused the message (${res.status})${detail ? `: ${detail}` : ""}`, retryable);
    }
    const id = body?.message_id;
    return { providerMessageId: typeof id === "string" || typeof id === "number" ? String(id) : null };
  }
}

/** The configured adapter, or null when SMS is not set up. */
export function smsAdapter(env: NodeJS.ProcessEnv = process.env): SmsAdapter | null {
  const provider = (env.SMS_PROVIDER ?? "").toLowerCase();
  if (provider !== "termii") return null;
  const key = env.TERMII_API_KEY;
  const sender = env.TERMII_SENDER_ID;
  if (!key || !sender) return null;
  return new TermiiAdapter(key, sender, env.TERMII_BASE_URL || DEFAULT_TERMII_URL);
}

/** Constant-time check of the webhook token (fails closed when none is configured). */
export function verifySmsWebhookToken(given: string | null, expected: string | undefined = process.env.SMS_WEBHOOK_TOKEN): boolean {
  if (!expected || expected.length < 16 || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Delivery reports from the provider webhook (one report or a list). Only
 * final states are returned: delivered, or failed (rejected, expired, DND,
 * failed). "Sent" and unknown states yield nothing.
 */
export function parseSmsReceipts(payload: unknown, now = new Date()): SmsReceipt[] {
  const items = Array.isArray(payload) ? payload : payload && typeof payload === "object" ? [payload] : [];
  const out: SmsReceipt[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const d = raw as { message_id?: unknown; messageId?: unknown; status?: unknown };
    const idRaw = d.message_id ?? d.messageId;
    const id = typeof idRaw === "string" || typeof idRaw === "number" ? String(idRaw) : "";
    const s = typeof d.status === "string" ? d.status.toLowerCase() : "";
    // Failures first: "undelivered" must not read as delivered.
    const status: SmsReceipt["status"] | null = /fail|reject|expire|dnd|undeliver/.test(s)
      ? "FAILED"
      : s.includes("deliver")
        ? "DELIVERED"
        : null;
    if (id && status) out.push({ providerMessageId: id, status, at: now });
  }
  return out;
}

/**
 * NOT-004 follow-up, for the console System health page: true when the SMS
 * provider answers with this server's key, false when configured but not
 * answering, null when SMS is not set up here. Termii: the balance endpoint
 * (no message is sent). The key never appears in the result.
 */
export async function checkSmsHealth(env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): Promise<boolean | null> {
  if (!smsAdapter(env)) return null;
  const base = (env.TERMII_BASE_URL || DEFAULT_TERMII_URL).replace(/\/+$/, "");
  try {
    const res = await fetchImpl(`${base}/api/get-balance?api_key=${encodeURIComponent(env.TERMII_API_KEY!)}`, { method: "GET", signal: AbortSignal.timeout(5_000) });
    return res.ok;
  } catch {
    return false;
  }
}
