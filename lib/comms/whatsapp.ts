import { timingSafeEqual } from "node:crypto";

/**
 * CON-006 / D-08: WhatsApp goes through an adapter. The pilot uses Evolution
 * API (unofficial; ban risk accepted for the pilot); Meta Cloud API replaces it
 * before scale by adding a second implementation of `WhatsAppAdapter` and
 * choosing it in `whatsappAdapter()`. Nothing else knows which one is in use.
 *
 * Config (all optional; without them WhatsApp messages are SKIPPED with a reason):
 *   EVOLUTION_API_URL      base URL of the Evolution API server
 *   EVOLUTION_API_KEY      its API key (sent as the `apikey` header)
 *   EVOLUTION_INSTANCE     the connected WhatsApp instance name
 *   WHATSAPP_WEBHOOK_TOKEN shared token the receipt webhook must present
 */

export type WhatsAppSendResult = { providerMessageId: string | null };
export type WhatsAppReceipt = { providerMessageId: string; status: "DELIVERED" | "READ" | "FAILED"; at: Date };

export interface WhatsAppAdapter {
  readonly name: string;
  sendText(to: string, text: string): Promise<WhatsAppSendResult>;
}

export class WhatsAppSendError extends Error {
  constructor(
    message: string,
    /** false = retrying will not help (bad number, rejected by provider). */
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "WhatsAppSendError";
  }
}

/**
 * Digits with the country code, as WhatsApp wants them. Nigerian local numbers
 * (0803…) get 234. Returns null when it cannot be a phone number.
 */
export function toWhatsAppNumber(raw: string | null | undefined, defaultCountry = "234"): string | null {
  if (!raw) return null;
  let digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  else if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = defaultCountry + digits.slice(1);
  digits = digits.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

export class EvolutionAdapter implements WhatsAppAdapter {
  readonly name = "evolution";
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly instance: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async sendText(to: string, text: string): Promise<WhatsAppSendResult> {
    const url = `${this.baseUrl.replace(/\/+$/, "")}/message/sendText/${encodeURIComponent(this.instance)}`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: this.apiKey },
        body: JSON.stringify({ number: to, text }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new WhatsAppSendError(`WhatsApp provider unreachable: ${err instanceof Error ? err.message : "network error"}`, true);
    }
    const body = (await res.json().catch(() => null)) as { key?: { id?: string }; message?: unknown; response?: { message?: unknown } } | null;
    if (!res.ok) {
      const detail = JSON.stringify(body?.response?.message ?? body?.message ?? "").slice(0, 200);
      // 4xx (except rate limits) = the number or message was refused: retrying sends the same refusal.
      const retryable = res.status >= 500 || res.status === 429 || res.status === 408;
      throw new WhatsAppSendError(`WhatsApp provider refused the message (${res.status})${detail && detail !== '""' ? `: ${detail}` : ""}`, retryable);
    }
    return { providerMessageId: body?.key?.id ?? null };
  }
}

/** The configured adapter, or null when WhatsApp is not set up. */
export function whatsappAdapter(env: NodeJS.ProcessEnv = process.env): WhatsAppAdapter | null {
  const url = env.EVOLUTION_API_URL;
  const key = env.EVOLUTION_API_KEY;
  const instance = env.EVOLUTION_INSTANCE;
  if (!url || !key || !instance) return null;
  return new EvolutionAdapter(url, key, instance);
}

/** Constant-time check of the webhook token (fails closed when none is configured). */
export function verifyWhatsAppWebhookToken(given: string | null, expected: string | undefined = process.env.WHATSAPP_WEBHOOK_TOKEN): boolean {
  if (!expected || expected.length < 16 || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const EVOLUTION_STATUS: Record<string, WhatsAppReceipt["status"]> = {
  DELIVERY_ACK: "DELIVERED",
  DELIVERED: "DELIVERED",
  READ: "READ",
  PLAYED: "READ",
  ERROR: "FAILED",
  FAILED: "FAILED",
};

/**
 * Delivery receipts from an Evolution `messages.update` webhook. Tolerant of
 * the v1/v2 payload shapes (one update or a list); anything else yields [].
 */
export function parseEvolutionReceipts(payload: unknown, now = new Date()): WhatsAppReceipt[] {
  if (!payload || typeof payload !== "object") return [];
  const p = payload as { event?: unknown; data?: unknown };
  const event = typeof p.event === "string" ? p.event.toLowerCase().replace(/_/g, ".") : "";
  if (event && event !== "messages.update") return [];
  const items = Array.isArray(p.data) ? p.data : p.data ? [p.data] : [];
  const out: WhatsAppReceipt[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const d = raw as { keyId?: unknown; key?: { id?: unknown }; messageId?: unknown; status?: unknown; update?: { status?: unknown } };
    const id = [d.keyId, d.key?.id, d.messageId].find((x): x is string => typeof x === "string" && x.length > 0);
    const statusRaw = [d.status, d.update?.status].find((x) => typeof x === "string" || typeof x === "number");
    const status = typeof statusRaw === "string" ? EVOLUTION_STATUS[statusRaw.toUpperCase()] : statusRaw === 3 ? "DELIVERED" : statusRaw === 4 || statusRaw === 5 ? "READ" : undefined;
    if (id && status) out.push({ providerMessageId: id, status, at: now });
  }
  return out;
}

export type WhatsAppInbound = { providerMessageId: string; from: string; name: string | null; text: string };

/**
 * CON-009: incoming text messages from an Evolution `messages.upsert` webhook
 * (support desk). Our own messages, group chats and non-text messages are
 * skipped. Tolerant of one message or a list; anything else yields [].
 */
export function parseEvolutionInbound(payload: unknown): WhatsAppInbound[] {
  if (!payload || typeof payload !== "object") return [];
  const p = payload as { event?: unknown; data?: unknown };
  const event = typeof p.event === "string" ? p.event.toLowerCase().replace(/_/g, ".") : "";
  if (event !== "messages.upsert") return [];
  const items = Array.isArray(p.data) ? p.data : p.data && typeof p.data === "object" && Array.isArray((p.data as { messages?: unknown }).messages) ? ((p.data as { messages: unknown[] }).messages) : p.data ? [p.data] : [];
  const out: WhatsAppInbound[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const d = raw as { key?: { id?: unknown; remoteJid?: unknown; fromMe?: unknown }; pushName?: unknown; message?: { conversation?: unknown; extendedTextMessage?: { text?: unknown } } };
    if (d.key?.fromMe === true) continue;
    const jid = typeof d.key?.remoteJid === "string" ? d.key.remoteJid : "";
    if (!jid.endsWith("@s.whatsapp.net")) continue;
    const id = typeof d.key?.id === "string" && d.key.id ? d.key.id : null;
    const text = [d.message?.conversation, d.message?.extendedTextMessage?.text].find((x): x is string => typeof x === "string" && x.trim().length > 0);
    const from = toWhatsAppNumber(`+${jid.split("@")[0]}`);
    if (!id || !text || !from) continue;
    out.push({ providerMessageId: id, from, name: typeof d.pushName === "string" && d.pushName.trim() ? d.pushName.trim() : null, text });
  }
  return out;
}
