/**
 * BIL-006: kobo arithmetic. BigInt end to end; no floats ever touch money.
 * (BigInt() calls instead of literals: tsconfig targets ES2017.)
 */
export const ZERO = BigInt(0);
const TEN_THOUSAND = BigInt(10_000);
const HALF_BPS = BigInt(5_000);

export function kobo(n: number | bigint | string): bigint {
  if (typeof n === "bigint") return n;
  if (typeof n === "number" && !Number.isInteger(n)) throw new Error(`kobo must be an integer, got ${n}`);
  return BigInt(n);
}

/** amount × bps / 10 000, rounded half-up (amount ≥ 0). */
export function applyBps(amount: bigint, bps: number): bigint {
  return (amount * BigInt(bps) + HALF_BPS) / TEN_THOUSAND;
}

/** Display: ₦1,234.56 from kobo. */
export function formatNaira(k: bigint | number): string {
  const v = typeof k === "bigint" ? k : BigInt(Math.trunc(k));
  const neg = v < ZERO;
  const abs = neg ? -v : v;
  const naira = abs / BigInt(100);
  const rem = abs % BigInt(100);
  const whole = naira.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}₦${whole}.${rem.toString().padStart(2, "0")}`;
}

/** JSON-safe: kobo as a decimal string (BigInt does not serialise). */
export const koboJson = (k: bigint | null | undefined) => (k === null || k === undefined ? null : k.toString());
