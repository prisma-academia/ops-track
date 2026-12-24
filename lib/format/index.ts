import { toDecimal, type DecimalInput } from "@/lib/shared/money";

/**
 * UX-007: one place that turns values into display text.
 *
 * Hydration-safe by construction: every function takes (or defaults) the
 * time zone and uses a fixed locale, so the server (a UTC container) and the
 * browser (any zone) render the same string. Money is formatted from its
 * decimal string, never through a float, so ₦0.1 + ₦0.2 shows ₦0.30.
 *
 * Defaults are the tenant defaults (NGN, Africa/Lagos); pass the tenant's
 * policy values (`getTenantPolicy`) where they differ.
 */

export const DEFAULT_CURRENCY = "NGN";
export const DEFAULT_TIME_ZONE = "Africa/Lagos";
const LOCALE = "en-NG";

const SYMBOLS: Record<string, string> = { NGN: "₦", USD: "$", GBP: "£", EUR: "€", GHS: "GH₵", KES: "KSh", XOF: "CFA ", ZAR: "R" };
export const currencySymbol = (currency: string = DEFAULT_CURRENCY) => SYMBOLS[currency] ?? `${currency} `;

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** "1234567.5" → "1,234,567.50" with exactly `decimals` places, half-even. */
export function formatDecimal(value: DecimalInput | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || value === "") return "—";
  let d;
  try {
    d = toDecimal(value);
  } catch {
    return "—";
  }
  const fixed = d.toDecimalPlaces(decimals).toFixed(decimals);
  const neg = fixed.startsWith("-") && !/^-0(\.0*)?$/.test(fixed);
  const [int, frac] = fixed.replace(/^-/, "").split(".");
  return `${neg ? "-" : ""}${group(int)}${frac ? `.${frac}` : ""}`;
}

const COMPACT = [
  { at: "1000000000000", suffix: "T" },
  { at: "1000000000", suffix: "B" },
  { at: "1000000", suffix: "M" },
  { at: "1000", suffix: "K" },
];

/** "₦1,234.50"; compact: "₦1.2M". Null/invalid → "—". */
export function formatMoney(value: DecimalInput | null | undefined, opts: { currency?: string; compact?: boolean; decimals?: number } = {}): string {
  if (value === null || value === undefined || value === "") return "—";
  let d;
  try {
    d = toDecimal(value);
  } catch {
    return "—";
  }
  const sym = currencySymbol(opts.currency);
  const neg = d.isNegative() && !d.isZero();
  const abs = d.abs();
  if (opts.compact) {
    for (const c of COMPACT) {
      if (abs.greaterThanOrEqualTo(c.at)) {
        const scaled = abs.dividedBy(c.at).toDecimalPlaces(1);
        return `${neg ? "-" : ""}${sym}${scaled.isInteger() ? scaled.toFixed(0) : scaled.toFixed(1)}${c.suffix}`;
      }
    }
    return `${neg ? "-" : ""}${sym}${formatDecimal(abs, abs.isInteger() ? 0 : 2)}`;
  }
  const rounded = d.toDecimalPlaces(opts.decimals ?? 2);
  return `${rounded.isNegative() && !rounded.isZero() ? "-" : ""}${sym}${formatDecimal(rounded.abs(), opts.decimals ?? 2)}`;
}

/** "33,000 L" (up to 2 decimals, trailing zeros dropped). */
export function formatLitres(value: DecimalInput | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || value === "") return "—";
  const s = formatDecimal(value, decimals);
  if (s === "—") return s;
  return `${s.includes(".") ? s.replace(/\.?0+$/, "") : s} L`;
}

/** "12.5%" from a percentage value (12.5, not 0.125). */
export const formatPercent = (value: DecimalInput | null | undefined, decimals = 1) => {
  const s = formatDecimal(value, decimals);
  return s === "—" ? s : `${s}%`;
};

type DateInput = Date | string | number | null | undefined;
const toDate = (v: DateInput): Date | null => {
  if (v === null || v === undefined || v === "") return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function dtf(timeZone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${timeZone}|${JSON.stringify(options)}`;
  let f = fmtCache.get(key);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat(LOCALE, { ...options, timeZone });
    } catch {
      f = new Intl.DateTimeFormat(LOCALE, { ...options, timeZone: "UTC" });
    }
    fmtCache.set(key, f);
  }
  return f;
}

/** Calendar parts of an instant in a time zone. */
export function zonedParts(at: Date, timeZone: string = DEFAULT_TIME_ZONE) {
  const parts = dtf(timeZone, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") % 24, minute: get("minute"), second: get("second") };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const clock = (h: number, m: number) => `${h % 12 || 12}:${pad(m)}${h >= 12 ? "pm" : "am"}`;

/** "23 Dec 2026" in the time zone. A `YYYY-MM-DD` string is a calendar day and is shown as is. */
export function formatDate(value: DateInput, timeZone: string = DEFAULT_TIME_ZONE): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-").map((x) => parseInt(x, 10));
    return m >= 1 && m <= 12 ? `${d} ${MONTHS[m - 1]} ${y}` : "—";
  }
  const at = toDate(value);
  if (!at) return "—";
  const p = zonedParts(at, timeZone);
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year}`;
}

/** "9:05am" in the time zone. */
export function formatTime(value: DateInput, timeZone: string = DEFAULT_TIME_ZONE): string {
  const at = toDate(value);
  if (!at) return "—";
  const p = zonedParts(at, timeZone);
  return clock(p.hour, p.minute);
}

/** "23 Dec 2026, 9:05am" in the time zone. */
export function formatDateTime(value: DateInput, timeZone: string = DEFAULT_TIME_ZONE): string {
  const at = toDate(value);
  if (!at) return "—";
  return `${formatDate(at, timeZone)}, ${formatTime(at, timeZone)}`;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "Wednesday, 23 December 2026" in the time zone (greetings, page headers). */
export function formatLongDate(value: DateInput, timeZone: string = DEFAULT_TIME_ZONE): string {
  let y: number, m: number, d: number;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    [y, m, d] = value.split("-").map((x) => parseInt(x, 10));
  } else {
    const at = toDate(value);
    if (!at) return "—";
    ({ year: y, month: m, day: d } = zonedParts(at, timeZone));
  }
  if (!(m >= 1 && m <= 12)) return "—";
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${d} ${LONG_MONTHS[m - 1]} ${y}`;
}

/** The tenant's display preferences (from TenantPolicy; see lib/format/tenant.ts). */
export type FormatPrefs = { currency: string; timeZone: string };
export const DEFAULT_FORMAT_PREFS: FormatPrefs = { currency: DEFAULT_CURRENCY, timeZone: DEFAULT_TIME_ZONE };

/**
 * The formatters bound to one tenant's currency and time zone, so a screen
 * passes the prefs once instead of on every call. Same text on the server
 * and in the browser (`useFormat()` in components/format-provider.tsx).
 */
export function formatterFor(prefs: FormatPrefs = DEFAULT_FORMAT_PREFS) {
  const { currency, timeZone } = prefs;
  return {
    currency,
    timeZone,
    symbol: currencySymbol(currency),
    money: (value: DecimalInput | null | undefined, opts: { compact?: boolean; decimals?: number } = {}) => formatMoney(value, { ...opts, currency }),
    litres: formatLitres,
    decimal: formatDecimal,
    percent: formatPercent,
    date: (value: DateInput) => formatDate(value, timeZone),
    time: (value: DateInput) => formatTime(value, timeZone),
    dateTime: (value: DateInput) => formatDateTime(value, timeZone),
    longDate: (value: DateInput) => formatLongDate(value, timeZone),
  };
}
export type Formatter = ReturnType<typeof formatterFor>;
