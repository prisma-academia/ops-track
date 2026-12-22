/**
 * PERF-001 (H-1): every list/report page is bounded by a date range taken from
 * the URL (`?from=YYYY-MM-DD&to=YYYY-MM-DD`). Dates are calendar days, matching
 * `@db.Date` columns such as SalesLog.logDate (stored as UTC midnight).
 */
export const DEFAULT_REPORT_DAYS = 31;
export const MAX_REPORT_DAYS = 366;

export type ReportRange = {
  /** Inclusive first day, YYYY-MM-DD. */
  from: string;
  /** Inclusive last day, YYYY-MM-DD. */
  to: string;
  /** UTC midnight of `from` (use with gte). */
  fromDate: Date;
  /** UTC midnight of the day after `to` (use with lt). */
  toExclusive: Date;
  /** True when the requested span exceeded MAX_REPORT_DAYS and was shortened. */
  clamped: boolean;
};

const DAY = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function parseDay(v: string | string[] | undefined): Date | null {
  const s = Array.isArray(v) ? v[0] : v;
  if (!s || !ISO_DAY.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d;
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** `today` is the caller's calendar day as YYYY-MM-DD (e.g. in the tenant's time zone). */
export function resolveReportRange(
  input: { from?: string | string[]; to?: string | string[] },
  today: string,
  opts: { defaultDays?: number; maxDays?: number } = {},
): ReportRange {
  const defaultDays = opts.defaultDays ?? DEFAULT_REPORT_DAYS;
  const maxDays = opts.maxDays ?? MAX_REPORT_DAYS;
  const todayDate = parseDay(today) ?? new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  let to = parseDay(input.to) ?? todayDate;
  let from = parseDay(input.from) ?? new Date(to.getTime() - (defaultDays - 1) * DAY);
  if (from > to) [from, to] = [to, from];
  let clamped = false;
  if ((to.getTime() - from.getTime()) / DAY + 1 > maxDays) {
    from = new Date(to.getTime() - (maxDays - 1) * DAY);
    clamped = true;
  }
  return { from: day(from), to: day(to), fromDate: from, toExclusive: new Date(to.getTime() + DAY), clamped };
}
