/**
 * BIL-001: thin typed client for the Yusr API (docs.yusr.ng). Server only.
 * - Bearer secret key; test/live decided by the key
 * - every POST carries an Idempotency-Key; the body is serialised once and
 *   the same bytes are resent on retry
 * - retries 429 (honouring Retry-After), 5xx, idempotency_in_progress and
 *   network errors with backoff; 15 s timeout per attempt
 * - errors surface as YusrError with the stable `code` and `request_id`
 */
export type YusrTransactionStatus =
  | "pending"
  | "paid"
  | "underpaid"
  | "overpaid"
  | "expired"
  | "late_payment"
  | "cancelled"
  | "failed"
  | "reversed";

export type YusrTransaction = {
  id: string;
  object: "transaction";
  mode: "test" | "live";
  status: YusrTransactionStatus;
  amount: number;
  amount_received: number;
  fee: number;
  fee_bearer: "merchant" | "customer";
  net_amount: number;
  currency: "NGN";
  reference: string;
  description?: string | null;
  customer: { name: string; email: string; phone?: string | null };
  payment_methods?: Array<"bank_transfer" | "card">;
  payment_method?: "bank_transfer" | "card" | null;
  payment?: { account_number: string; bank_name: string; account_name: string; amount: number; expires_at: string } | null;
  flags?: { overpaid: boolean; underpaid: boolean; late: boolean };
  payments?: Array<{ id: string; amount: number; received_at: string; method?: string }>;
  metadata?: Record<string, string | number | boolean | null>;
  created_at: string;
  updated_at: string;
  paid_at: string | null;
  expires_at: string;
  checkout_url?: string | null;
  settlement_account?: string | null;
};

export type CreateTransactionInput = {
  /** Kobo, integer > 0. */
  amount: number;
  /** Unique per account+mode, ≤100 chars of [A-Za-z0-9._-:/]. */
  reference: string;
  customer: { name: string; email: string; phone?: string };
  settlement_account?: string;
  description?: string;
  payment_methods?: Array<"bank_transfer" | "card">;
  /** 600–259200 seconds. */
  expires_in?: number;
  metadata?: Record<string, string | number | boolean | null>;
};

export class YusrError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
    readonly param?: string,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "YusrError";
  }
}

export type YusrClientOptions = {
  secretKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  maxRetries?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const REFERENCE_RE = /^[A-Za-z0-9._\-:/]{1,100}$/;

export function validateCreateInput(input: CreateTransactionInput): void {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new YusrError(400, "invalid_request", "amount must be a positive integer in kobo", undefined, "amount");
  if (!REFERENCE_RE.test(input.reference)) throw new YusrError(400, "invalid_request", "invalid reference", undefined, "reference");
  if (input.expires_in !== undefined && (input.expires_in < 600 || input.expires_in > 259200)) {
    throw new YusrError(400, "invalid_request", "expires_in must be between 600 and 259200", undefined, "expires_in");
  }
  if (input.metadata && Object.keys(input.metadata).length > 20) throw new YusrError(400, "invalid_request", "metadata has more than 20 keys", undefined, "metadata");
}

export class YusrClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: YusrClientOptions) {
    if (!opts.secretKey) throw new Error("Yusr secret key is not configured");
    this.baseUrl = (opts.baseUrl ?? "https://api.yusr.ng").replace(/\/+$/, "");
    this.fetchImpl = opts.fetch ?? fetch;
    this.maxRetries = opts.maxRetries ?? 3;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  get mode(): "test" | "live" {
    return this.opts.secretKey.startsWith("sk_live_") ? "live" : "test";
  }

  async createTransaction(input: CreateTransactionInput, idempotencyKey: string): Promise<YusrTransaction> {
    validateCreateInput(input);
    return this.request<YusrTransaction>("POST", "/v1/transactions", input, idempotencyKey);
  }

  /**
   * Like createTransaction, but a 409 duplicate_reference returns the
   * existing transaction (Yusr includes it in the error body).
   */
  async createOrGetTransaction(input: CreateTransactionInput, idempotencyKey: string): Promise<YusrTransaction> {
    try {
      return await this.createTransaction(input, idempotencyKey);
    } catch (e) {
      const body = e instanceof YusrError ? (e.body as { transaction?: YusrTransaction } | undefined) : undefined;
      if (e instanceof YusrError && e.code === "duplicate_reference" && body?.transaction) return body.transaction;
      throw e;
    }
  }

  retrieveTransaction(id: string): Promise<YusrTransaction> {
    return this.request<YusrTransaction>("GET", `/v1/transactions/${encodeURIComponent(id)}`);
  }

  cancelTransaction(id: string, idempotencyKey = `cancel-${id}`): Promise<YusrTransaction> {
    return this.request<YusrTransaction>("POST", `/v1/transactions/${encodeURIComponent(id)}/cancel`, undefined, idempotencyKey);
  }

  createClientToken(transactionId: string): Promise<{ token: string; expires_at: string }> {
    return this.request("POST", `/v1/transactions/${encodeURIComponent(transactionId)}/client-token`, undefined, `client-token-${transactionId}-${Math.floor(Date.now() / 600_000)}`);
  }

  retrieveEvent(id: string): Promise<import("./webhook").YusrEvent> {
    return this.request("GET", `/v1/events/${encodeURIComponent(id)}`);
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.opts.secretKey}`,
      accept: "application/json",
      "user-agent": "opstrack-billing/1",
    };
    if (payload !== undefined) headers["content-type"] = "application/json";
    if (method === "POST") headers["idempotency-key"] = idempotencyKey ?? crypto.randomUUID();

    let attempt = 0;
    for (;;) {
      let res: Response | null = null;
      let networkError: unknown = null;
      try {
        res = await this.fetchImpl(`${this.baseUrl}${path}`, {
          method,
          headers,
          body: payload,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (e) {
        networkError = e;
      }

      if (res && res.ok) return (await res.json()) as T;

      let errBody: { error?: { code?: string; message?: string; request_id?: string; param?: string } } | undefined;
      if (res) {
        try {
          errBody = await res.json();
        } catch {
          errBody = undefined;
        }
      }
      const code = errBody?.error?.code ?? (networkError ? "network_error" : `http_${res?.status}`);
      const retryable =
        networkError !== null ||
        res!.status === 429 ||
        res!.status >= 500 ||
        code === "idempotency_in_progress";
      if (retryable && attempt < this.maxRetries) {
        const retryAfter = Number(res?.headers.get("retry-after") ?? "0");
        const backoff = Math.min(8000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250);
        await this.sleep(Math.max(backoff, retryAfter * 1000));
        attempt++;
        continue;
      }
      if (networkError) throw new YusrError(0, "network_error", String((networkError as Error)?.message ?? networkError));
      throw new YusrError(
        res!.status,
        code,
        errBody?.error?.message ?? `Yusr request failed with HTTP ${res!.status}`,
        errBody?.error?.request_id ?? res!.headers.get("x-request-id") ?? undefined,
        errBody?.error?.param,
        errBody,
      );
    }
  }
}

/** Platform billing client from env (null when Yusr is not configured). */
export function platformYusr(): YusrClient | null {
  const key = process.env.YUSR_SECRET_KEY;
  if (!key) return null;
  return new YusrClient({ secretKey: key, baseUrl: process.env.YUSR_API_BASE });
}
