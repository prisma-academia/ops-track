import { constants, createDecipheriv, createPublicKey, publicEncrypt, type KeyObject } from "node:crypto";
import {
  EInvoiceError, IRN_RE, buildIrn, irnInvoicePart, nrsPayloadProblems,
  type EInvoiceParty, type EInvoicePayload, type EInvoicePaymentUpdate, type EInvoiceResult, type EInvoiceTransport,
} from "./adapter";

/**
 * FIN-011 / Q15: the official NRS e-invoicing API (MBS), from the published
 * docs (einvoice.nrs.gov.ng/docs). The business integrates directly with its
 * own API key and secret; every request carries them as `x-api-key` and
 * `x-api-secret` with JSON bodies.
 *
 * Order for one document (invoice or credit note):
 *   1. GET  /api/v1/invoice/confirm/{IRN}      already signed? (safe retry after a timeout)
 *   2. POST /api/v1/invoice/irn/validate       invoice_reference, business_id, irn
 *   3. POST /api/v1/invoice/validate           the full UBL (JSON) payload
 *   4. POST /api/v1/invoice/sign               the same payload; 201 = signed
 *   5. GET  /api/v1/invoice/confirm/{IRN}      read back (not fatal)
 *   6. PATCH /api/v1/invoice/transmit/{IRN}    only with NRS_EINVOICE_TRANSMIT=1 (B2B exchange)
 * Then the QR is made locally: `{ irn: "<IRN>.<unix seconds>", certificate }`
 * encrypted with the NRS public key from crypto_keys.txt (RSA, PKCS#1 v1.5,
 * as `openssl pkeyutl -encrypt`), base64. The QR image encodes that text.
 *
 * Payments: PATCH /api/v1/invoice/update/{IRN} with payment_status PARTIAL
 * (amount required) or PAID. The signed copy: GET /api/v1/invoice/download/{IRN}
 * returns `{ iv_hex, pub, data }`, AES-256-CFB with the key `pub` followed by
 * the start of the API key (32 bytes in all).
 *
 * Retries: a call is retried here (twice, short backoff) only on 429 and 5xx,
 * never on 502 from transmit (the docs: do not resend). Anything else is a
 * typed `EInvoiceError` with `retryable` set, which the service turns into
 * the retry queue. Secrets are never put in errors or logs.
 */

export type NrsConfig = {
  baseUrl: string;
  apiKey: string;
  apiSecret: string;
  publicKey: KeyObject;
  certificate: string;
  defaultBusinessId: string | null;
  defaultServiceId: string | null;
  timeoutMs: number;
  invoiceTypeCode: string;
  creditNoteTypeCode: string;
  transmit: boolean;
  maxRetries: number;
};

export const NRS_DEFAULT_BASE_URL = "https://einvoice1.nrs.gov.ng";
// The NRS code list (GET /api/v1/invoice/resources/invoice-types) gives 381 = Commercial Invoice, 380 = Credit Note.
const DEFAULT_INVOICE_TYPE_CODE = "381";
const DEFAULT_CREDIT_NOTE_TYPE_CODE = "380";

/** crypto_keys.txt gives `public_key` as base64 of a PEM; a PEM (with \n escapes) or base64 DER also works. */
export function parseNrsPublicKey(raw: string): KeyObject {
  const text = raw.trim();
  let pem = text.includes("BEGIN") ? text.replace(/\\n/g, "\n") : Buffer.from(text, "base64").toString("utf8");
  if (!pem.includes("BEGIN")) pem = `-----BEGIN PUBLIC KEY-----\n${text.replace(/\s+/g, "").match(/.{1,64}/g)?.join("\n") ?? ""}\n-----END PUBLIC KEY-----\n`;
  return createPublicKey(pem);
}

/** Reads NRS_EINVOICE_*; `config` is null (with the missing names) until every required value is set. */
export function nrsConfigFromEnv(env: NodeJS.ProcessEnv = process.env): { config: NrsConfig | null; missing: string[] } {
  const v = (k: string) => env[k]?.trim() || "";
  const required = ["NRS_EINVOICE_API_KEY", "NRS_EINVOICE_API_SECRET", "NRS_EINVOICE_PUBLIC_KEY", "NRS_EINVOICE_CERTIFICATE"];
  const missing = required.filter((k) => !v(k));
  if (missing.length) return { config: null, missing };
  let publicKey: KeyObject;
  try {
    publicKey = parseNrsPublicKey(v("NRS_EINVOICE_PUBLIC_KEY"));
  } catch {
    return { config: null, missing: ["NRS_EINVOICE_PUBLIC_KEY (not a readable public key)"] };
  }
  const timeout = Number(v("NRS_EINVOICE_TIMEOUT_MS"));
  return {
    missing: [],
    config: {
      baseUrl: (v("NRS_EINVOICE_BASE_URL") || NRS_DEFAULT_BASE_URL).replace(/\/+$/, ""),
      apiKey: v("NRS_EINVOICE_API_KEY"),
      apiSecret: v("NRS_EINVOICE_API_SECRET"),
      publicKey,
      certificate: v("NRS_EINVOICE_CERTIFICATE"),
      defaultBusinessId: v("NRS_EINVOICE_BUSINESS_ID") || null,
      defaultServiceId: v("NRS_EINVOICE_SERVICE_ID") || null,
      timeoutMs: Number.isFinite(timeout) && timeout >= 1000 ? Math.min(timeout, 120_000) : 20_000,
      invoiceTypeCode: v("NRS_EINVOICE_INVOICE_TYPE_CODE") || DEFAULT_INVOICE_TYPE_CODE,
      creditNoteTypeCode: v("NRS_EINVOICE_CREDIT_NOTE_TYPE_CODE") || DEFAULT_CREDIT_NOTE_TYPE_CODE,
      transmit: v("NRS_EINVOICE_TRANSMIT") === "1",
      maxRetries: 2,
    },
  };
}

// ── Payload mapping (pure) ──────────────────────────────────────────────────

/** HSN (goods) or ISIC (services) classification for our item codes. */
const CLASSIFICATION: Record<string, { hsn?: string; isic?: string; category: string; unit: string }> = {
  PMS: { hsn: "2710.12", category: "Motor spirit (petrol, PMS)", unit: "LTR" },
  AGO: { hsn: "2710.19", category: "Gas oil (automotive diesel, AGO)", unit: "LTR" },
  DPK: { hsn: "2710.19", category: "Kerosene (DPK)", unit: "LTR" },
  LPG: { hsn: "2711.19", category: "Liquefied petroleum gas (LPG)", unit: "KGM" },
  LUBRICANTS: { hsn: "2710.19", category: "Lubricating oils", unit: "LTR" },
  HAULAGE: { isic: "4923", category: "Freight transport by road", unit: "C62" },
  SERVICES: { isic: "4730", category: "Retail sale of automotive fuel in specialised stores", unit: "C62" },
};
const classify = (itemCode: string) => CLASSIFICATION[itemCode] ?? CLASSIFICATION.SERVICES;

const num = (s: string | number) => Math.round(Number(s) * 100) / 100;

/** NRS wants telephone numbers in international form (+234…). Null when it can't tell. */
export function nrsTelephone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^\d+]/g, "");
  if (/^\+\d{8,15}$/.test(digits)) return digits;
  if (/^0\d{10}$/.test(digits)) return `+234${digits.slice(1)}`;
  if (/^234\d{10}$/.test(digits)) return `+${digits}`;
  return null;
}

/** Tax category for a VAT rate (the NRS tax-categories list). */
export function taxCategory(ratePercent: number): "STANDARD_VAT" | "ZERO_VAT" | "REDUCED_VAT" {
  if (ratePercent === 0) return "ZERO_VAT";
  return ratePercent === 7.5 ? "STANDARD_VAT" : "REDUCED_VAT";
}

function party(p: EInvoiceParty, description?: string | null) {
  const address = p.address
    ? Object.fromEntries(Object.entries({
        street_name: p.address.street, city_name: p.address.city, postal_zone: p.address.postalZone, state: p.address.state, country: p.address.country || "NG",
      }).filter(([, v]) => v))
    : { country: "NG" };
  const telephone = nrsTelephone(p.telephone);
  return {
    party_name: p.name,
    ...(p.tin ? { tin: p.tin.replace(/\s/g, "") } : {}),
    ...(p.email ? { email: p.email } : {}),
    ...(telephone ? { telephone } : {}),
    ...(description ? { business_description: description } : {}),
    postal_address: address,
  };
}

/** The NRS invoice (UBL, JSON) for one document. Pure. */
export function toNrsInvoice(p: EInvoicePayload, irn: string, businessId: string, codes: { invoice: string; creditNote: string }) {
  const byRate = new Map<number, { taxable: number; tax: number }>();
  for (const l of p.lines) {
    const rate = num(l.vatRate);
    const g = byRate.get(rate) ?? { taxable: 0, tax: 0 };
    g.taxable += Number(l.amount);
    g.tax += Number(l.vatAmount);
    byRate.set(rate, g);
  }
  const subtotal = num(p.totals.subtotal);
  const total = num(p.totals.total);
  return {
    business_id: businessId,
    irn,
    issue_date: p.issueDate,
    ...(p.issueTime ? { issue_time: p.issueTime } : {}),
    ...(p.dueDate ? { due_date: p.dueDate } : {}),
    invoice_type_code: p.documentKind === "CREDIT_NOTE" ? codes.creditNote : codes.invoice,
    payment_status: p.paymentStatus,
    ...(p.note ? { note: p.note.slice(0, 500) } : {}),
    document_currency_code: p.currency,
    tax_currency_code: p.currency,
    invoice_kind: p.customer.tin ? "B2B" : "B2C",
    order_reference: irnInvoicePart(p.invoiceNumber),
    ...(p.billingReference ? { billing_reference: [{ irn: p.billingReference.irn, issue_date: p.billingReference.issueDate }] } : {}),
    accounting_supplier_party: party(p.supplier, p.supplier.description),
    accounting_customer_party: party(p.customer),
    tax_total: [{
      tax_amount: num(p.totals.vat),
      tax_subtotal: [...byRate.entries()].map(([rate, g]) => ({ taxable_amount: num(g.taxable), tax_amount: num(g.tax), tax_category: { id: taxCategory(rate), percent: rate } })),
    }],
    legal_monetary_total: { line_extension_amount: subtotal, tax_exclusive_amount: subtotal, tax_inclusive_amount: total, payable_amount: total },
    invoice_line: p.lines.map((l) => {
      const c = classify(l.itemCode);
      return {
        ...(c.hsn ? { hsn_code: c.hsn, product_category: c.category } : { isic_code: c.isic, service_category: c.category }),
        invoiced_quantity: Number(l.quantity),
        line_extension_amount: num(l.amount),
        item: { name: c.category, description: l.description.slice(0, 255) || c.category, sellers_item_identification: l.itemCode },
        price: { price_amount: Number(l.unitPrice), base_quantity: 1, price_unit: c.unit },
      };
    }),
  };
}

/** The QR text: `{ irn: "<IRN>.<unix seconds>", certificate }` encrypted with the NRS public key, base64. */
export function nrsQrData(irn: string, certificate: string, publicKey: KeyObject, now = new Date()): string {
  const message = JSON.stringify({ irn: `${irn}.${Math.floor(now.getTime() / 1000)}`, certificate });
  return publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(message, "utf8")).toString("base64");
}

/** Decrypt a downloaded invoice: AES-256-CFB, key = pub + the start of the API key (32 bytes), IV from hex, data base64url. */
export function decryptNrsDownload(d: { iv_hex: string; pub: string; data: string }, apiKey: string): string {
  const key = Buffer.from(`${d.pub}${apiKey}`.slice(0, 32), "utf8");
  if (key.length !== 32) throw new EInvoiceError("NRS sent a download key of the wrong length.", false);
  const decipher = createDecipheriv("aes-256-cfb", key, Buffer.from(d.iv_hex, "hex"));
  return Buffer.concat([decipher.update(Buffer.from(d.data, "base64url")), decipher.final()]).toString("utf8");
}

/** A readable message from an NRS error body (`message`, `data.message`, `errors` as text, list or map). */
export function nrsErrorMessage(status: number, body: unknown): string {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const data = (b.data && typeof b.data === "object" ? b.data : {}) as Record<string, unknown>;
  const head = [b.message, data.message, b.error].find((x) => typeof x === "string" && x.trim()) as string | undefined;
  const errs = b.errors ?? data.errors;
  const detail = typeof errs === "string" ? errs : Array.isArray(errs) ? errs.map(String).join("; ") : errs && typeof errs === "object" ? Object.entries(errs).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`).join("; ") : "";
  const text = [head, detail].filter(Boolean).join(" ");
  return `NRS ${status}: ${text || "no details"}`.slice(0, 480);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class NrsTransport implements EInvoiceTransport {
  readonly name = "nrs" as const;
  readonly isTest = false;
  constructor(private readonly cfg: NrsConfig, private readonly fetchImpl: typeof fetch = fetch) {}

  private async call(method: "GET" | "POST" | "PATCH", path: string, body?: unknown, opts: { retryOn502?: boolean } = {}): Promise<{ status: number; body: unknown }> {
    const retryOn502 = opts.retryOn502 ?? true;
    let lastError: EInvoiceError | null = null;
    for (let attempt = 0; attempt <= this.cfg.maxRetries; attempt++) {
      if (attempt > 0) await sleep(Math.min(500 * 3 ** (attempt - 1), 5_000));
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.cfg.timeoutMs);
      let res: Response;
      try {
        res = await this.fetchImpl(`${this.cfg.baseUrl}${path}`, {
          method,
          headers: { Accept: "application/json", "Content-Type": "application/json", "x-api-key": this.cfg.apiKey, "x-api-secret": this.cfg.apiSecret },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: ctrl.signal,
          cache: "no-store",
        });
      } catch (err) {
        clearTimeout(timer);
        const timedOut = err instanceof Error && err.name === "AbortError";
        lastError = new EInvoiceError(timedOut ? `NRS did not answer within ${Math.round(this.cfg.timeoutMs / 1000)} s.` : "Could not reach NRS (network error).", true);
        continue;
      }
      clearTimeout(timer);
      const text = await res.text().catch(() => "");
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = { message: text.slice(0, 200) };
      }
      if (res.ok) return { status: res.status, body: parsed };
      const retryable = res.status === 429 || (res.status >= 500 && (retryOn502 || res.status !== 502));
      lastError = new EInvoiceError(nrsErrorMessage(res.status, parsed), retryable, res.status);
      if (!retryable) throw lastError;
      const after = Number(res.headers.get("retry-after"));
      if (Number.isFinite(after) && after > 0 && after <= 5) await sleep(after * 1000);
    }
    throw lastError ?? new EInvoiceError("NRS did not answer.", true);
  }

  /** The invoice NRS holds for this IRN, or null when NRS has none. */
  async confirm(irn: string): Promise<Record<string, unknown> | null> {
    try {
      const r = await this.call("GET", `/api/v1/invoice/confirm/${encodeURIComponent(irn)}`);
      const data = (r.body as { data?: unknown } | null)?.data;
      return data && typeof data === "object" ? (data as Record<string, unknown>) : {};
    } catch (err) {
      if (err instanceof EInvoiceError && err.status === 404) return null;
      throw err;
    }
  }

  async submit(p: EInvoicePayload): Promise<EInvoiceResult> {
    const problems = nrsPayloadProblems({ ...p, nrs: { businessId: p.nrs.businessId ?? this.cfg.defaultBusinessId, serviceId: p.nrs.serviceId ?? this.cfg.defaultServiceId } });
    if (problems.length) throw new EInvoiceError(problems.join(" "), false);
    const businessId = (p.nrs.businessId ?? this.cfg.defaultBusinessId)!;
    const irn = buildIrn(p.invoiceNumber, (p.nrs.serviceId ?? this.cfg.defaultServiceId)!, p.issueDate);
    if (!IRN_RE.test(irn)) throw new EInvoiceError(`The IRN ${irn} isn't in the NRS format (number-SERVICEID-YYYYMMDD).`, false);

    // A retry after a timeout may find the invoice already signed: then only the QR is left to make.
    // Only a busy or down NRS stops here; any other answer means "not signed yet" and the steps below decide.
    const existing = await this.confirm(irn).catch((err: unknown) => {
      if (err instanceof EInvoiceError && err.retryable) throw err;
      return null;
    });
    if (!existing) {
      const invoice = toNrsInvoice(p, irn, businessId, { invoice: this.cfg.invoiceTypeCode, creditNote: this.cfg.creditNoteTypeCode });
      await this.call("POST", "/api/v1/invoice/irn/validate", { invoice_reference: irnInvoicePart(p.invoiceNumber), business_id: businessId, irn });
      await this.call("POST", "/api/v1/invoice/validate", invoice);
      try {
        await this.call("POST", "/api/v1/invoice/sign", invoice);
      } catch (err) {
        // 409 "IRN already registered": a sign that timed out on our side went through.
        if (!(err instanceof EInvoiceError && err.status === 409 && (await this.confirm(irn)))) throw err;
      }
      await this.confirm(irn).catch(() => null);
      if (this.cfg.transmit && p.customer.tin) {
        // Exchange to the buyer's access point. A 502 means it was recorded but not delivered: never resent automatically.
        await this.call("PATCH", `/api/v1/invoice/transmit/${encodeURIComponent(irn)}`, undefined, { retryOn502: false }).catch(() => null);
      }
    }
    return { irn, qrData: nrsQrData(irn, this.cfg.certificate, this.cfg.publicKey), live: true };
  }

  async updatePayment(irn: string, u: EInvoicePaymentUpdate): Promise<void> {
    const body = { payment_status: u.status, ...(u.amount && Number(u.amount) > 0 && u.status !== "REJECTED" ? { amount: num(u.amount) } : {}), ...(u.reference ? { reference: u.reference.slice(0, 120) } : {}) };
    try {
      await this.call("PATCH", `/api/v1/invoice/update/${encodeURIComponent(irn)}`, body);
    } catch (err) {
      // 409 "payment status is final": NRS already has it as paid; nothing more to send.
      if (err instanceof EInvoiceError && err.status === 409 && u.status === "PAID") return;
      throw err;
    }
  }

  async fetchSigned(irn: string): Promise<Record<string, unknown> | null> {
    const r = await this.call("GET", `/api/v1/invoice/download/${encodeURIComponent(irn)}`);
    const d = (r.body as { data?: { iv_hex?: string; pub?: string; data?: string } } | null)?.data;
    if (!d?.iv_hex || !d.pub || !d.data) throw new EInvoiceError("NRS sent an empty download.", false);
    const text = decryptNrsDownload({ iv_hex: d.iv_hex, pub: d.pub, data: d.data }, this.cfg.apiKey);
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return { raw: text.slice(0, 5_000) };
    }
  }
}
