import { createHash } from "node:crypto";

/**
 * FIN-011 (`13` B2, US-16.2): NRS e-invoicing (MBS) goes through an adapter.
 * A licensed System Integrator / Access Point Provider is reached by adding a
 * second implementation of `EInvoiceTransport` and choosing it in
 * `eInvoiceTransport()`. Nothing else knows which one is in use.
 *
 * Until a provider is contracted only the stub exists: it makes a test IRN
 * (prefixed `STUB-`) and QR text locally and sends nothing anywhere. Each
 * workspace turns e-invoicing on in Tax settings (off by default).
 *
 * Config (optional):
 *   EINVOICE_STUB_FAIL=1   the stub fails every submission (to exercise the retry queue)
 */

export type EInvoicePayload = {
  invoiceNumber: string;
  issueDate: string;
  dueDate: string | null;
  currency: "NGN";
  supplier: { name: string; tin: string; vatNumber: string | null };
  customer: { name: string; tin: string | null; email: string | null; address: string | null };
  lines: { description: string; itemCode: string; quantity: string; unitPrice: string; amount: string; vatRate: string; vatAmount: string }[];
  totals: { subtotal: string; vat: string; total: string };
};

export type EInvoiceResult = { irn: string; qrData: string };

export interface EInvoiceTransport {
  readonly name: string;
  /** True when the IRN is a local test value and nothing reached NRS. */
  readonly isTest: boolean;
  submit(payload: EInvoicePayload): Promise<EInvoiceResult>;
}

export class EInvoiceError extends Error {
  constructor(
    message: string,
    /** false = retrying will not help (rejected payload, provider not configured). */
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "EInvoiceError";
  }
}

/** Checks every provider would make before sending. Pure; returns the problems found. */
export function payloadProblems(p: EInvoicePayload): string[] {
  const problems: string[] = [];
  if (!/^\d{8,14}(-\d{4})?$/.test(p.supplier.tin.replace(/\s/g, ""))) problems.push("The business TIN doesn't look right (8 to 14 digits, optionally -0001).");
  if (!p.lines.length) problems.push("The invoice has no lines.");
  if (!p.issueDate) problems.push("The invoice has no issue date.");
  return problems;
}

export class StubEInvoiceTransport implements EInvoiceTransport {
  readonly name = "stub";
  readonly isTest = true;
  constructor(private readonly fail = false) {}

  async submit(p: EInvoicePayload): Promise<EInvoiceResult> {
    if (this.fail) throw new EInvoiceError("The stub e-invoice transport is set to fail (EINVOICE_STUB_FAIL).", true);
    const digest = createHash("sha256").update(JSON.stringify([p.supplier.tin, p.invoiceNumber, p.issueDate, p.totals.total])).digest("hex").slice(0, 8).toUpperCase();
    const irn = `STUB-${p.invoiceNumber}-${digest}-${p.issueDate.replace(/-/g, "")}`;
    const qrData = JSON.stringify({ irn, tin: p.supplier.tin, date: p.issueDate, total: p.totals.total, vat: p.totals.vat, test: true });
    return { irn, qrData };
  }
}

export const EINVOICE_PROVIDERS = ["stub"] as const;
export type EInvoiceProvider = (typeof EINVOICE_PROVIDERS)[number];

/** The transport for a workspace's chosen provider, or null when it isn't available here. */
export function eInvoiceTransport(provider: string, env: NodeJS.ProcessEnv = process.env): EInvoiceTransport | null {
  if (provider === "stub") return new StubEInvoiceTransport(env.EINVOICE_STUB_FAIL === "1");
  return null;
}

/** Wait before the next try: 15 min, 30, 1 h, 2 h … capped at a day. Pure. */
export function retryDelayMs(attempts: number): number {
  return Math.min(15 * 60_000 * 2 ** Math.max(0, attempts - 1), 24 * 3_600_000);
}

/** Give up retrying on its own after this many tries (staff can still retry). */
export const MAX_AUTO_ATTEMPTS = 8;
