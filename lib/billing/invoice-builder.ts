import { applyBps, ZERO } from "./money";

/**
 * BIL-006: pure invoice maths. Lines are priced in kobo; VAT is one line on
 * the taxable subtotal (credits/discounts reduce the taxable base), rounded
 * half-up once at invoice level.
 */
export type LineKind = "PLAN" | "ADDON" | "PRORATION" | "CREDIT" | "DISCOUNT";

export type LineInput = { kind: LineKind; description: string; quantity: number; unitKobo: bigint };
export type BuiltLine = LineInput & { amountKobo: bigint };

export type BuiltInvoice = {
  lines: BuiltLine[];
  subtotalKobo: bigint;
  vatKobo: bigint;
  totalKobo: bigint;
};

export function buildInvoice(lines: LineInput[], vatBps: number): BuiltInvoice {
  if (!Number.isInteger(vatBps) || vatBps < 0 || vatBps > 10_000) throw new Error("vatBps must be 0..10000");
  const built = lines.map((l) => {
    if (!Number.isInteger(l.quantity) || l.quantity < 0) throw new Error("quantity must be a non-negative integer");
    return { ...l, amountKobo: l.unitKobo * BigInt(l.quantity) };
  });
  const raw = built.reduce((a, l) => a + l.amountKobo, ZERO);
  // Credits/discounts can never make an invoice negative.
  const subtotalKobo = raw > ZERO ? raw : ZERO;
  const vatKobo = applyBps(subtotalKobo, vatBps);
  return { lines: built, subtotalKobo, vatKobo, totalKobo: subtotalKobo + vatKobo };
}

/** Invoice number OT-2027-000123. */
export function formatInvoiceNumber(year: number, seq: number, prefix = "OT"): string {
  return `${prefix}-${year}-${String(seq).padStart(6, "0")}`;
}

const DAY = 86_400_000;

/** Calendar-aware period end: +1 month / +1 year, clamped to month end (Jan 31 → Feb 28/29). */
export function addInterval(start: Date, interval: "MONTH" | "YEAR", count = 1): Date {
  const d = new Date(start.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  if (interval === "MONTH") d.setUTCMonth(d.getUTCMonth() + count);
  else d.setUTCFullYear(d.getUTCFullYear() + count);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/**
 * BIL-010: charge for the unused part of a period, by whole days remaining
 * (a started day counts), rounded half-up. Returns 0 outside the period.
 */
export function prorate(amountKobo: bigint, periodStart: Date, periodEnd: Date, from: Date): bigint {
  const total = Math.round((periodEnd.getTime() - periodStart.getTime()) / DAY);
  if (total <= 0 || from >= periodEnd) return ZERO;
  const remaining = Math.min(total, Math.ceil((periodEnd.getTime() - Math.max(from.getTime(), periodStart.getTime())) / DAY));
  return (amountKobo * BigInt(remaining) * BigInt(2) + BigInt(total)) / (BigInt(total) * BigInt(2));
}
