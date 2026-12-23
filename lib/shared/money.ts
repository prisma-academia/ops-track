import Decimal from "decimal.js";
import { z } from "zod";

/**
 * DM-001: money and quantity primitives (`09` §5).
 *
 * Amounts are never JavaScript numbers. They are `Decimal` values (decimal.js,
 * the same library behind `Prisma.Decimal`, so Prisma values can be passed in
 * directly) and leave the process as fixed-point strings.
 *
 *   Amounts (₦)      numeric(18,2)  2 dp, rounded half-even at line level
 *   Unit prices      numeric(18,4)  up to 4 dp; price × litres rounded at the line total
 *   Litres           numeric(14,3)  up to 3 dp
 *
 * This file has no server-only imports: it is safe in client components and the worker.
 */

/** An isolated Decimal constructor: global decimal.js settings elsewhere cannot change ours. */
const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN, toExpNeg: -40, toExpPos: 40 });

export type Money = Decimal;
export type Quantity = Decimal;

/** Anything a money value can be built from: a string, a finite number, or a Decimal (including `Prisma.Decimal`). */
export type DecimalInput = string | number | { toFixed(dp?: number): string } | { toString(): string };

export const MONEY_SCALE = 2;
export const UNIT_PRICE_SCALE = 4;
export const QUANTITY_SCALE = 3;
/** numeric(18,2): 16 integer digits. */
export const MONEY_MAX_ABS = new D("9999999999999999.99");
/** numeric(14,3): 11 integer digits. */
export const QUANTITY_MAX_ABS = new D("99999999999.999");

export class MoneyParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyParseError";
  }
}

const PLAIN = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

/**
 * Parse to a Decimal. Strings may use thousands commas ("1,250.50"); anything
 * else non-numeric, NaN or Infinity throws `MoneyParseError`. Numbers go
 * through their shortest string form, so `0.1` is exactly 0.1, not 0.1000000000000000055….
 */
export function toDecimal(value: DecimalInput): Decimal {
  if (Decimal.isDecimal(value)) return new D(value as Decimal);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new MoneyParseError(`Not a finite number: ${value}`);
    return new D(String(value));
  }
  if (typeof value === "string") {
    const s = value.trim().replace(/,(?=\d{3}(\D|$))/g, "");
    if (!PLAIN.test(s)) throw new MoneyParseError(`Not a number: "${value}"`);
    return new D(s);
  }
  if (value && typeof value === "object") {
    // Prisma.Decimal from a different decimal.js copy, or any decimal-like value.
    const s = "toFixed" in value && typeof value.toFixed === "function" ? value.toFixed() : String(value);
    return toDecimal(s);
  }
  throw new MoneyParseError(`Not a number: ${String(value)}`);
}

/** Round an amount to kobo, half-even (banker's rounding). */
export const roundMoney = (value: DecimalInput): Money => toDecimal(value).toDecimalPlaces(MONEY_SCALE, D.ROUND_HALF_EVEN);
/** Round litres to 3 dp, half-even. */
export const roundQuantity = (value: DecimalInput): Quantity => toDecimal(value).toDecimalPlaces(QUANTITY_SCALE, D.ROUND_HALF_EVEN);

/** A money amount (exact; not rounded). Use `roundMoney` when a stored line total is produced. */
export const money = (value: DecimalInput): Money => toDecimal(value);
export const quantity = (value: DecimalInput): Quantity => toDecimal(value);

export const ZERO_MONEY: Money = new D(0);

/** Unit price × litres, rounded once at the line total. */
export function lineTotal(unitPrice: DecimalInput, litres: DecimalInput): Money {
  return roundMoney(toDecimal(unitPrice).times(toDecimal(litres)));
}

/** Exact sum (no intermediate rounding). */
export function sumMoney(values: Iterable<DecimalInput | null | undefined>): Money {
  let total = new D(0);
  for (const v of values) if (v !== null && v !== undefined) total = total.plus(toDecimal(v));
  return total;
}

/**
 * Split an amount into parts proportional to weights, in kobo, so the parts
 * always add back to the amount exactly (largest-remainder; ties go to the
 * earlier part). Weights must be ≥ 0 and not all zero.
 */
export function allocateMoney(amount: DecimalInput, weights: DecimalInput[]): Money[] {
  const total = roundMoney(amount);
  const w = weights.map(toDecimal);
  if (w.some((x) => x.isNegative())) throw new MoneyParseError("Weights must not be negative");
  const wSum = w.reduce((a, b) => a.plus(b), new D(0));
  if (wSum.isZero()) throw new MoneyParseError("Weights must not all be zero");
  const kobo = total.times(100);
  const raw = w.map((x) => kobo.times(x).dividedBy(wSum));
  const floors = raw.map((r) => r.toDecimalPlaces(0, D.ROUND_FLOOR));
  let left = kobo.minus(floors.reduce((a, b) => a.plus(b), new D(0))).toNumber();
  const order = raw.map((r, i) => ({ i, rem: r.minus(floors[i]) })).sort((a, b) => b.rem.comparedTo(a.rem) || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    floors[i] = floors[i].plus(1);
    left -= 1;
  }
  return floors.map((f) => f.dividedBy(100));
}

/** Fixed-point string for JSON and Prisma writes: "1234.50". */
export const moneyString = (value: DecimalInput): string => roundMoney(value).toFixed(MONEY_SCALE);
export const quantityString = (value: DecimalInput): string => roundQuantity(value).toFixed(QUANTITY_SCALE);

/** Kobo (BigInt) ↔ naira Decimal, for the billing module which works in kobo. */
export const fromKobo = (k: bigint): Money => new D(k.toString()).dividedBy(100);
export function toKobo(value: DecimalInput): bigint {
  return BigInt(roundMoney(value).times(100).toFixed(0));
}

// ── zod ──────────────────────────────────────────────────────────────────────

type DecimalSchemaOptions = {
  /** Most decimal places accepted (input with more is rejected, not rounded). */
  scale?: number;
  min?: DecimalInput;
  max?: DecimalInput;
  /** Reject zero and negatives. */
  positive?: boolean;
  /** Reject negatives (default true for money). */
  nonNegative?: boolean;
  label?: string;
};

function zDecimal(defaults: Required<Pick<DecimalSchemaOptions, "scale" | "label">> & { maxAbs: Decimal }, opts: DecimalSchemaOptions = {}) {
  const scale = opts.scale ?? defaults.scale;
  const label = opts.label ?? defaults.label;
  const nonNegative = opts.nonNegative ?? true;
  return z.union([z.string(), z.number()]).transform((input, ctx): Decimal => {
    let d: Decimal;
    try {
      d = toDecimal(input);
    } catch {
      ctx.addIssue({ code: "custom", message: `${label} must be a number` });
      return z.NEVER;
    }
    if (d.decimalPlaces() > scale) {
      ctx.addIssue({ code: "custom", message: `${label} can have at most ${scale} decimal places` });
      return z.NEVER;
    }
    if (d.abs().greaterThan(defaults.maxAbs)) {
      ctx.addIssue({ code: "custom", message: `${label} is too large` });
      return z.NEVER;
    }
    if (opts.positive && !d.greaterThan(0)) {
      ctx.addIssue({ code: "custom", message: `${label} must be more than zero` });
      return z.NEVER;
    }
    if (nonNegative && d.isNegative()) {
      ctx.addIssue({ code: "custom", message: `${label} cannot be negative` });
      return z.NEVER;
    }
    if (opts.min !== undefined && d.lessThan(toDecimal(opts.min))) {
      ctx.addIssue({ code: "custom", message: `${label} must be at least ${toDecimal(opts.min).toFixed()}` });
      return z.NEVER;
    }
    if (opts.max !== undefined && d.greaterThan(toDecimal(opts.max))) {
      ctx.addIssue({ code: "custom", message: `${label} must be at most ${toDecimal(opts.max).toFixed()}` });
      return z.NEVER;
    }
    return d;
  });
}

/** Amount in naira: string or number in, Decimal out; at most 2 dp; not negative unless `nonNegative: false`. */
export const zMoney = (opts?: DecimalSchemaOptions) => zDecimal({ scale: MONEY_SCALE, label: opts?.label ?? "Amount", maxAbs: MONEY_MAX_ABS }, opts);
/** Price per litre: at most 4 dp. */
export const zUnitPrice = (opts?: DecimalSchemaOptions) => zDecimal({ scale: UNIT_PRICE_SCALE, label: opts?.label ?? "Price", maxAbs: MONEY_MAX_ABS }, opts);
/** Litres: at most 3 dp. */
export const zLitres = (opts?: DecimalSchemaOptions) => zDecimal({ scale: QUANTITY_SCALE, label: opts?.label ?? "Litres", maxAbs: QUANTITY_MAX_ABS }, opts);
