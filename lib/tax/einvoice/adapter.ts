import { createHash } from "node:crypto";

/**
 * FIN-011 (`13` B2, US-16.2): NRS e-invoicing (MBS) goes through an adapter.
 * Two transports exist:
 *
 * - `stub`: makes a test IRN (prefixed `STUB-`) and QR text locally and sends
 *   nothing anywhere. Q15: only test and demo workspaces may use it on the
 *   live server (console switch `einvoice_test`).
 * - `nrs`: the official NRS e-invoicing API (`./nrs.ts`): validate IRN,
 *   validate, sign, confirm, payment updates and credit notes. Q15: only
 *   workspaces the console allows (`einvoice_nrs`) on a server with
 *   EINVOICE_TRANSPORT=nrs and the NRS keys.
 *
 * Each workspace turns e-invoicing on in Tax settings (off by default).
 *
 * Config (optional):
 *   EINVOICE_TRANSPORT=stub|nrs   which transports this server offers (default stub)
 *   EINVOICE_STUB_FAIL=1          the stub fails every submission (to exercise the retry queue)
 *   NRS_EINVOICE_*                see `nrsConfigFromEnv` in ./nrs.ts
 */

export type EInvoiceAddress = { street: string | null; city: string | null; state: string | null; postalZone: string | null; country: string };
export type EInvoiceParty = { name: string; tin: string | null; email: string | null; telephone: string | null; address: EInvoiceAddress | null };

export type EInvoicePayload = {
  /** INVOICE = a sale (commercial invoice); CREDIT_NOTE = reverses part or all of an earlier invoice. */
  documentKind: "INVOICE" | "CREDIT_NOTE";
  /** The number printed on the document (INV-000001, CN-000001). The IRN uses it with the dashes taken out. */
  invoiceNumber: string;
  issueDate: string;
  /** HH:MM:SS, business time (Africa/Lagos). */
  issueTime: string | null;
  dueDate: string | null;
  currency: "NGN";
  supplier: EInvoiceParty & { tin: string; vatNumber: string | null; description: string | null };
  customer: EInvoiceParty;
  lines: { description: string; itemCode: string; quantity: string; unitPrice: string; amount: string; vatRate: string; vatAmount: string }[];
  totals: { subtotal: string; vat: string; total: string };
  /** What NRS records at signing: PAID when the document is already settled, else PENDING. */
  paymentStatus: "PENDING" | "PAID";
  /** Credit notes: the invoice they reverse (its IRN and issue date). */
  billingReference: { irn: string; issueDate: string } | null;
  note: string | null;
  /** NRS identity of the issuing business (tax profile, else the deployment defaults). */
  nrs: { businessId: string | null; serviceId: string | null };
};

export type EInvoiceResult = {
  irn: string;
  qrData: string;
  /** True when NRS signed it (the live API); false for the stub. */
  live: boolean;
};

export type EInvoicePaymentUpdate = { status: "PARTIAL" | "PAID" | "REJECTED"; amount: string | null; reference: string | null };

export interface EInvoiceTransport {
  readonly name: EInvoiceProvider;
  /** True when the IRN is a local test value and nothing reached NRS. */
  readonly isTest: boolean;
  submit(payload: EInvoicePayload): Promise<EInvoiceResult>;
  /** Tell NRS an invoice was paid (in part or in full). */
  updatePayment(irn: string, update: EInvoicePaymentUpdate): Promise<void>;
  /** The signed invoice as NRS holds it (decrypted), or null when the transport keeps no copy. */
  fetchSigned(irn: string): Promise<Record<string, unknown> | null>;
}

export class EInvoiceError extends Error {
  constructor(
    message: string,
    /** false = retrying will not help (rejected payload, provider not configured). */
    readonly retryable: boolean,
    /** HTTP status from the provider, when it answered. */
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "EInvoiceError";
  }
}

/** Letters and digits only, upper case: the invoice part of an IRN (NRS: "no special characters"). */
export function irnInvoicePart(invoiceNumber: string): string {
  return invoiceNumber.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

/** NRS IRN: invoice number, service ID (8 letters/digits), issue date as YYYYMMDD, joined by dashes. Pure. */
export function buildIrn(invoiceNumber: string, serviceId: string, issueDate: string): string {
  return `${irnInvoicePart(invoiceNumber)}-${serviceId.trim().toUpperCase()}-${issueDate.replace(/-/g, "")}`;
}

/** The IRN shape the NRS tools check (`^[A-Z0-9]+-[A-Z0-9]{8}-\d{8}$`). */
export const IRN_RE = /^[A-Z0-9]+-[A-Z0-9]{8}-\d{8}$/;
export const SERVICE_ID_RE = /^[A-Za-z0-9]{8}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Checks every provider would make before sending. Pure; returns the problems found. */
export function payloadProblems(p: EInvoicePayload): string[] {
  const problems: string[] = [];
  if (!/^\d{8,14}(-\d{4})?$/.test(p.supplier.tin.replace(/\s/g, ""))) problems.push("The business TIN doesn't look right (8 to 14 digits, optionally -0001).");
  if (!p.lines.length) problems.push("The invoice has no lines.");
  if (!p.issueDate) problems.push("The invoice has no issue date.");
  if (!irnInvoicePart(p.invoiceNumber)) problems.push("The invoice has no number.");
  if (p.documentKind === "CREDIT_NOTE" && !p.billingReference) problems.push("A credit note needs the IRN of the invoice it reverses.");
  return problems;
}

/** Extra checks for the live NRS API (mandatory fields in its schema). Pure. */
export function nrsPayloadProblems(p: EInvoicePayload): string[] {
  const problems = payloadProblems(p);
  if (!p.nrs.serviceId || !SERVICE_ID_RE.test(p.nrs.serviceId)) problems.push("Enter the 8-character NRS service ID in Tax settings.");
  if (!p.nrs.businessId || !UUID_RE.test(p.nrs.businessId)) problems.push("Enter the NRS business ID in Tax settings.");
  if (!p.supplier.email) problems.push("Add the company e-mail in workspace settings (NRS needs the supplier's e-mail).");
  if (!p.customer.email) problems.push("The client has no e-mail address (NRS needs the buyer's e-mail).");
  if (p.customer.tin && !/^\d{8,14}(-\d{4})?$/.test(p.customer.tin.replace(/\s/g, ""))) problems.push("The client's TIN doesn't look right (8 to 14 digits, optionally -0001).");
  if (p.lines.some((l) => !(Number(l.quantity) > 0))) problems.push("Every line needs a quantity above zero.");
  return problems;
}

export class StubEInvoiceTransport implements EInvoiceTransport {
  readonly name = "stub" as const;
  readonly isTest = true;
  constructor(private readonly fail = false) {}

  async submit(p: EInvoicePayload): Promise<EInvoiceResult> {
    if (this.fail) throw new EInvoiceError("The stub e-invoice transport is set to fail (EINVOICE_STUB_FAIL).", true);
    const digest = createHash("sha256").update(JSON.stringify([p.supplier.tin, p.invoiceNumber, p.issueDate, p.totals.total])).digest("hex").slice(0, 8).toUpperCase();
    const irn = `STUB-${p.invoiceNumber}-${digest}-${p.issueDate.replace(/-/g, "")}`;
    const qrData = JSON.stringify({ irn, tin: p.supplier.tin, date: p.issueDate, total: p.totals.total, vat: p.totals.vat, test: true });
    return { irn, qrData, live: false };
  }

  async updatePayment(): Promise<void> {
    if (this.fail) throw new EInvoiceError("The stub e-invoice transport is set to fail (EINVOICE_STUB_FAIL).", true);
  }

  async fetchSigned(): Promise<null> {
    return null;
  }
}

export const EINVOICE_PROVIDERS = ["stub", "nrs"] as const;
export type EInvoiceProvider = (typeof EINVOICE_PROVIDERS)[number];

/** Transports this server offers: the stub always, NRS only with EINVOICE_TRANSPORT=nrs. */
export function serverTransports(env: NodeJS.ProcessEnv = process.env): EInvoiceProvider[] {
  return (env.EINVOICE_TRANSPORT ?? "stub").trim().toLowerCase() === "nrs" ? ["stub", "nrs"] : ["stub"];
}

/** Wait before the next try: 15 min, 30, 1 h, 2 h … capped at a day. Pure. */
export function retryDelayMs(attempts: number): number {
  return Math.min(15 * 60_000 * 2 ** Math.max(0, attempts - 1), 24 * 3_600_000);
}

/** Give up retrying on its own after this many tries (staff can still retry). */
export const MAX_AUTO_ATTEMPTS = 8;
