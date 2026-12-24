import { timingSafeEqual } from "node:crypto";
import { TermiiClient, TermiiError, termiiClient, toTermiiNumber, type TermiiChannel } from "./termii";

/**
 * NOT-004: SMS goes through an adapter, like WhatsApp (lib/comms/whatsapp.ts).
 * The first implementation talks to Termii through the real client
 * (lib/comms/termii.ts); another provider plugs in by adding a second
 * `SmsAdapter` and choosing it in `smsAdapter()`. Nothing else knows which
 * one is in use.
 *
 * Config (all optional; without them SMS deliveries are SKIPPED with a reason):
 *   SMS_PROVIDER       "termii" or blank (Termii is the only one today)
 *   TERMII_API_KEY     the account's API key
 *   TERMII_SENDER_ID   the approved sender id (3 to 11 characters)
 *   TERMII_BASE_URL    the account's base URL from the Termii dashboard
 *   SMS_WEBHOOK_TOKEN  legacy shared token for /api/webhooks/sms. Termii itself
 *                      reports to /api/webhooks/termii (signed, TERMII_WEBHOOK_SECRET).
 */

export type SmsSendResult = { providerMessageId: string | null };
export type SmsReceipt = { providerMessageId: string; status: "DELIVERED" | "FAILED"; at: Date };

/** "generic" for notices, "dnd" for alerts and codes (Termii routes). */
export type SmsSendOptions = { channel?: TermiiChannel };

export interface SmsAdapter {
  readonly name: string;
  sendText(to: string, text: string, opts?: SmsSendOptions): Promise<SmsSendResult>;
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

/**
 * Termii through the real client. Notices go on the generic route; alerts
 * and codes ask for "dnd" (it reaches numbers on the DND list). Only 429,
 * 5xx and network failures are retried (by the client, then by the
 * delivery's own backoff); a 4xx refusal fails the delivery at once.
 */
export class TermiiAdapter implements SmsAdapter {
  readonly name = "termii";
  private readonly client: TermiiClient;
  constructor(apiKey: string, senderId: string, baseUrl: string = DEFAULT_TERMII_URL, fetchImpl: typeof fetch = fetch) {
    this.client = new TermiiClient({ apiKey, senderId, baseUrl: baseUrl.replace(/\/+$/, ""), otpChannel: "dnd", webhookSecret: "" }, fetchImpl);
  }

  async sendText(to: string, text: string, opts: SmsSendOptions = {}): Promise<SmsSendResult> {
    if (!toTermiiNumber(to)) throw new SmsSendError("The mobile number can't be used for SMS.", false);
    try {
      const { messageId } = await this.client.send(to, text, opts.channel ?? "generic");
      return { providerMessageId: messageId };
    } catch (err) {
      if (err instanceof TermiiError) throw new SmsSendError(err.message.replace(/^Termii/, "SMS provider"), err.retryable);
      throw new SmsSendError("SMS provider unreachable.", true);
    }
  }
}

/** The configured adapter, or null when SMS is not set up (no key or no sender id). */
export function smsAdapter(env: NodeJS.ProcessEnv = process.env): SmsAdapter | null {
  const provider = (env.SMS_PROVIDER ?? "").trim().toLowerCase();
  if (provider && provider !== "termii") return null;
  const key = env.TERMII_API_KEY?.trim();
  const sender = env.TERMII_SENDER_ID?.trim();
  if (!key || !sender) return null;
  return new TermiiAdapter(key, sender, env.TERMII_BASE_URL?.trim() || DEFAULT_TERMII_URL);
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
  try {
    return (await termiiClient(env, fetchImpl).balance()) !== null;
  } catch {
    return false;
  }
}
