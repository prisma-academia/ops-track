import { createHmac, timingSafeEqual } from "node:crypto";
import { logger } from "@/lib/logger";

/**
 * NOT-004 / SS-002: the Termii API client (developers.termii.com). Every call
 * the app makes to Termii goes through here: plain SMS (one number or a list),
 * bulk SMS in chunks of 100, phone OTP (send token / verify token), the
 * account balance, the sender-id list and request, and the delivery-report
 * signature check.
 *
 * Termii authenticates with `api_key` in the JSON body (POST) or the query
 * string (GET). The key never leaves this file: it is not logged, not put in
 * an error message and not returned.
 *
 * Config (.env):
 *   TERMII_BASE_URL        the account's base URL from the Termii dashboard (per region)
 *   TERMII_API_KEY         blank = this client is a no-op logger (development): nothing is sent
 *   TERMII_SENDER_ID       approved sender id, 3 to 11 characters
 *   TERMII_WEBHOOK_SECRET  secret Termii signs delivery reports with (X-Termii-Signature)
 *   TERMII_OTP_CHANNEL     route for one-time codes, "dnd" (default) or "generic"
 *
 * Channels: "generic" for notices (announcements, broadcasts); "dnd" for
 * one-time codes and system alerts, because the generic route does not reach
 * numbers on the Do-Not-Disturb list and MTN holds generic traffic at night.
 */

export type TermiiChannel = "dnd" | "generic";

export type TermiiConfig = {
  baseUrl: string;
  apiKey: string;
  senderId: string;
  otpChannel: TermiiChannel;
  webhookSecret: string;
};

export class TermiiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    /** Only 429 and 5xx (and network failures) are worth trying again. */
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "TermiiError";
  }
}

export type TermiiSendResult = { messageId: string | null; balance: number | null; dryRun: boolean };
export type TermiiTokenResult = { pinId: string; to: string; dryRun: boolean };
export type TermiiBalance = { balance: number; currency: string };
export type TermiiSenderId = { senderId: string; status: string; country: string | null; createdAt: string | null };

/** Termii takes at most 100 numbers per request. */
export const TERMII_BATCH = 100;
/** Development only, with no key: the code the no-op client accepts. */
export const TERMII_DEV_PIN = "000000";

const DEFAULT_BASE_URL = "https://api.ng.termii.com";
const RETRIES = 2;

/**
 * A Nigerian mobile number as Termii wants it: 234 then 10 digits, no "+".
 * Accepts 080..., 80..., +234..., 234..., 00234... with spaces or dashes.
 * Other countries pass through when already international (10 to 15 digits).
 */
export function toTermiiNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.trim().replace(/[\s\-().]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  else if (d.startsWith("00")) d = d.slice(2);
  if (!/^\d+$/.test(d)) return null;
  if (d.startsWith("2340")) d = `234${d.slice(4)}`; // "+234 0803..." typed with the trunk zero
  if (d.length === 11 && d.startsWith("0")) d = `234${d.slice(1)}`;
  else if (d.length === 10 && /^[789]/.test(d)) d = `234${d}`;
  if (d.startsWith("234")) return /^234[789][01]\d{8}$/.test(d) ? d : null;
  return d.length >= 10 && d.length <= 15 ? d : null;
}

/** Config from the environment, or null when no API key is set (the no-op client). */
export function termiiConfig(env: NodeJS.ProcessEnv = process.env): TermiiConfig | null {
  const apiKey = (env.TERMII_API_KEY ?? "").trim();
  if (!apiKey) return null;
  return {
    baseUrl: ((env.TERMII_BASE_URL ?? "").trim() || DEFAULT_BASE_URL).replace(/\/+$/, ""),
    apiKey,
    senderId: (env.TERMII_SENDER_ID ?? "").trim(),
    otpChannel: (env.TERMII_OTP_CHANNEL ?? "").trim().toLowerCase() === "generic" ? "generic" : "dnd",
    webhookSecret: (env.TERMII_WEBHOOK_SECRET ?? "").trim(),
  };
}

type Fetch = typeof fetch;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function str(v: unknown): string | null {
  return typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null;
}
function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}
/** Termii's error text, cut short, with anything that looks like the key removed. */
function detail(body: unknown, apiKey: string): string {
  const raw = body && typeof body === "object" ? ((body as Record<string, unknown>).message ?? (body as Record<string, unknown>).error) : body;
  const text = typeof raw === "string" ? raw : "";
  return text.split(apiKey).join("[key]").slice(0, 200);
}

export class TermiiClient {
  constructor(
    private readonly config: TermiiConfig | null,
    private readonly fetchImpl: Fetch = fetch,
    private readonly retryDelayMs = 500,
  ) {}

  /** False = no API key here: every call is logged and nothing is sent. */
  get configured(): boolean {
    return !!this.config;
  }

  get senderId(): string | null {
    return this.config?.senderId || null;
  }

  get otpChannel(): TermiiChannel {
    return this.config?.otpChannel ?? "dnd";
  }

  private noop(op: string, fields: Record<string, unknown>) {
    // Says so plainly, so a developer knows the message never left the server. No key to log.
    logger.info({ provider: "termii", op, ...fields }, "termii_not_configured_noop: TERMII_API_KEY is blank, nothing was sent");
  }

  /** One HTTP call with retries on 429 / 5xx / network errors only. */
  private async call(method: "GET" | "POST", path: string, payload: Record<string, unknown> = {}): Promise<unknown> {
    const cfg = this.config!;
    let url = `${cfg.baseUrl}${path}`;
    const init: RequestInit = { method, headers: { "Content-Type": "application/json", Accept: "application/json" } };
    if (method === "GET") {
      const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, String(v)])), api_key: cfg.apiKey });
      url = `${url}?${qs}`;
    } else {
      init.body = JSON.stringify({ ...payload, api_key: cfg.apiKey });
    }
    let last: TermiiError | null = null;
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      if (attempt > 0) await sleep(this.retryDelayMs * 2 ** (attempt - 1));
      let res: Response;
      try {
        res = await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(15_000) });
      } catch (err) {
        last = new TermiiError(`Termii unreachable: ${err instanceof Error ? err.name : "network error"}`, null, true);
        continue;
      }
      const body: unknown = await res.json().catch(() => null);
      if (res.ok) return body;
      const retryable = res.status === 429 || res.status >= 500;
      const why = detail(body, cfg.apiKey);
      last = new TermiiError(`Termii refused the request (${res.status})${why ? `: ${why}` : ""}`, res.status, retryable);
      if (!retryable) break;
    }
    logger.warn({ provider: "termii", path, status: last?.status ?? null, retryable: last?.retryable }, "termii_request_failed");
    throw last!;
  }

  private requireSender(): string {
    const s = this.config?.senderId;
    if (!s || s.length < 3 || s.length > 11) throw new TermiiError("TERMII_SENDER_ID is missing or not 3 to 11 characters.", null, false);
    return s;
  }

  /** Plain SMS to one number, or up to 100 at once (the same text). */
  async send(to: string | string[], sms: string, channel: TermiiChannel = "generic"): Promise<TermiiSendResult> {
    const list = (Array.isArray(to) ? to : [to]).map((n) => toTermiiNumber(n));
    if (list.some((n) => !n)) throw new TermiiError("A mobile number can't be used for SMS.", null, false);
    if (list.length > TERMII_BATCH) throw new TermiiError(`At most ${TERMII_BATCH} numbers per request; use sendBulk.`, null, false);
    if (!this.config) {
      this.noop("send", { recipients: list.length, channel, chars: sms.length });
      return { messageId: null, balance: null, dryRun: true };
    }
    const from = this.requireSender();
    const body = (await this.call("POST", "/api/sms/send", { to: list.length === 1 ? list[0] : list, from, sms, type: "plain", channel })) as Record<string, unknown> | null;
    return { messageId: str(body?.message_id_str) ?? str(body?.message_id), balance: num(body?.balance), dryRun: false };
  }

  /**
   * The same text to many numbers through the bulk endpoint, 100 per request.
   * Bad numbers are left out and reported; a failing chunk does not stop the others.
   */
  async sendBulk(to: string[], sms: string, channel: TermiiChannel = "generic"): Promise<{ sent: number; invalid: string[]; results: Array<{ numbers: string[]; messageId: string | null; error: string | null }> }> {
    const invalid: string[] = [];
    const numbers = [...new Set(to.flatMap((raw) => {
      const n = toTermiiNumber(raw);
      if (!n) invalid.push(raw);
      return n ? [n] : [];
    }))];
    const results: Array<{ numbers: string[]; messageId: string | null; error: string | null }> = [];
    let sent = 0;
    for (let i = 0; i < numbers.length; i += TERMII_BATCH) {
      const chunk = numbers.slice(i, i + TERMII_BATCH);
      if (!this.config) {
        this.noop("sendBulk", { recipients: chunk.length, channel, chars: sms.length });
        results.push({ numbers: chunk, messageId: null, error: null });
        sent += chunk.length;
        continue;
      }
      try {
        const body = (await this.call("POST", "/api/sms/send/bulk", { to: chunk, from: this.requireSender(), sms, type: "plain", channel })) as Record<string, unknown> | null;
        results.push({ numbers: chunk, messageId: str(body?.message_id_str) ?? str(body?.message_id), error: null });
        sent += chunk.length;
      } catch (err) {
        results.push({ numbers: chunk, messageId: null, error: err instanceof Error ? err.message : "Bulk send failed." });
      }
    }
    return { sent, invalid, results };
  }

  /** Phone OTP: Termii makes and texts the code; we keep only the pin id. `ttlMinutes` 1 to 60. */
  async sendToken(input: { to: string; text: string; pinLength?: number; ttlMinutes?: number; attempts?: number }): Promise<TermiiTokenResult> {
    const to = toTermiiNumber(input.to);
    if (!to) throw new TermiiError("The mobile number can't be used.", null, false);
    const placeholder = "< 1234 >";
    if (!input.text.includes(placeholder)) throw new TermiiError("The OTP text needs the < 1234 > placeholder.", null, false);
    if (!this.config) {
      this.noop("sendToken", { channel: this.otpChannel, devPin: process.env.NODE_ENV === "development" ? TERMII_DEV_PIN : undefined });
      return { pinId: `noop-${Date.now().toString(36)}`, to, dryRun: true };
    }
    const body = (await this.call("POST", "/api/sms/otp/send", {
      message_type: "NUMERIC",
      pin_type: "NUMERIC",
      to,
      from: this.requireSender(),
      channel: this.otpChannel,
      pin_attempts: Math.max(1, input.attempts ?? 3),
      pin_time_to_live: Math.min(60, Math.max(1, input.ttlMinutes ?? 10)),
      pin_length: Math.min(8, Math.max(4, input.pinLength ?? 6)),
      pin_placeholder: placeholder,
      message_text: input.text,
    })) as Record<string, unknown> | null;
    const pinId = str(body?.pinId) ?? str(body?.pin_id);
    if (!pinId) throw new TermiiError("Termii did not return a pin id.", null, false);
    return { pinId, to, dryRun: false };
  }

  /** True only when Termii says verified ("True" or true). Anything else, including errors 4xx, is false. */
  async verifyToken(pinId: string, pin: string): Promise<boolean> {
    if (!this.config) {
      const ok = process.env.NODE_ENV === "development" && pinId.startsWith("noop-") && pin === TERMII_DEV_PIN;
      this.noop("verifyToken", { accepted: ok });
      return ok;
    }
    try {
      const body = (await this.call("POST", "/api/sms/otp/verify", { pin_id: pinId, pin })) as Record<string, unknown> | null;
      const v = body?.verified;
      return v === true || (typeof v === "string" && v.toLowerCase() === "true");
    } catch (err) {
      if (err instanceof TermiiError && !err.retryable) return false; // wrong or expired pin
      throw err;
    }
  }

  /** The account balance (no message is sent). */
  async balance(): Promise<TermiiBalance | null> {
    if (!this.config) {
      this.noop("balance", {});
      return null;
    }
    const body = (await this.call("GET", "/api/get-balance")) as Record<string, unknown> | null;
    return { balance: num(body?.balance) ?? 0, currency: str(body?.currency) ?? "NGN" };
  }

  /** Sender ids on the account and their approval state. */
  async senderIds(): Promise<TermiiSenderId[]> {
    if (!this.config) {
      this.noop("senderIds", {});
      return [];
    }
    const body = (await this.call("GET", "/api/sender-id")) as { content?: unknown } | null;
    const rows = Array.isArray(body?.content) ? body.content : [];
    return rows.flatMap((r: unknown) => {
      if (!r || typeof r !== "object") return [];
      const o = r as Record<string, unknown>;
      const senderId = str(o.sender_id);
      return senderId ? [{ senderId, status: str(o.status) ?? "unknown", country: str(o.country), createdAt: str(o.createdAt) }] : [];
    });
  }

  /** Ask Termii to approve a new sender id. */
  async requestSenderId(input: { senderId: string; useCase: string; company: string }): Promise<string> {
    if (!/^[A-Za-z0-9 ]{3,11}$/.test(input.senderId)) throw new TermiiError("A sender id is 3 to 11 letters or digits.", null, false);
    if (!this.config) {
      this.noop("requestSenderId", { senderId: input.senderId });
      return "Not sent: TERMII_API_KEY is blank on this server.";
    }
    const body = (await this.call("POST", "/api/sender-id/request", { sender_id: input.senderId, use_case: input.useCase, company: input.company })) as Record<string, unknown> | null;
    return str(body?.message) ?? "Requested.";
  }
}

/** The client for this server's environment (a no-op logger when the key is blank). */
export function termiiClient(env: NodeJS.ProcessEnv = process.env, fetchImpl: Fetch = fetch): TermiiClient {
  return new TermiiClient(termiiConfig(env), fetchImpl);
}

/**
 * Delivery-report signature: `X-Termii-Signature` is HMAC-SHA512 of the raw
 * body with TERMII_WEBHOOK_SECRET, hex encoded (case ignored). Compared in
 * constant time. Fails closed without a secret (16+ characters) or header.
 */
export function verifyTermiiSignature(rawBody: string, signature: string | null, secret: string | undefined = process.env.TERMII_WEBHOOK_SECRET): boolean {
  if (!secret || secret.trim().length < 16 || !signature) return false;
  const given = signature.trim().toLowerCase().replace(/^sha512=/, "");
  if (!/^[0-9a-f]{128}$/.test(given)) return false;
  const expected = createHmac("sha512", secret.trim()).update(rawBody, "utf8").digest();
  const got = Buffer.from(given, "hex");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/**
 * A Termii delivery report reduced to what we store: the message id, the raw
 * status text (kept on the delivery row) and its final meaning. "Message Sent"
 * and "Received" are not final (null outcome).
 */
export type TermiiReport = { messageId: string; status: string; outcome: "DELIVERED" | "FAILED" | null; receiver: string | null };

export function parseTermiiReports(payload: unknown): TermiiReport[] {
  const items = Array.isArray(payload) ? payload : payload && typeof payload === "object" ? [payload] : [];
  const out: TermiiReport[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    const messageId = str(o.message_id) ?? str(o.messageId) ?? str(o.id);
    const status = (str(o.status) ?? "").trim();
    if (!messageId || !status) continue;
    const s = status.toLowerCase();
    const outcome = /fail|reject|expire|dnd|undeliver/.test(s) ? "FAILED" : s.includes("deliver") ? "DELIVERED" : null;
    out.push({ messageId, status: status.slice(0, 60), outcome, receiver: str(o.receiver) });
  }
  return out;
}
