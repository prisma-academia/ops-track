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

/** Today's calendar day (YYYY-MM-DD) in a time zone; UTC if the zone is invalid. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** The instant a calendar day (YYYY-MM-DD) starts in a time zone. */
export function zonedDayStart(day: string, timeZone: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(guess));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const localAsUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return new Date(guess - (localAsUtc - guess));
}

/** Timestamp bounds of a report range in a time zone (for createdAt-style columns). */
export function zonedRangeBounds(range: Pick<ReportRange, "from" | "to">, timeZone: string): { start: Date; endExclusive: Date } {
  const next = new Date(`${range.to}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { start: zonedDayStart(range.from, timeZone), endExclusive: zonedDayStart(next.toISOString().slice(0, 10), timeZone) };
}

/**
 * UX-007: inclusive instant bounds for a dashboard date filter
 * (`?from=YYYY-MM-DD&to=YYYY-MM-DD`) in the tenant's time zone. A missing
 * `to` is today there; a missing `from` is `defaultDays` days back. Before,
 * pages called `setHours(0, 0, 0, 0)` in the server's zone (UTC), so a
 * Lagos day started an hour late and the first hour of each day fell into
 * the previous one. No span cap, unlike `resolveReportRange` lists.
 */
export function zonedDashboardRange(
  input: { from?: string | string[]; to?: string | string[] },
  timeZone: string,
  opts: { defaultDays?: number; now?: Date } = {},
): { from: Date; to: Date; days: Pick<ReportRange, "from" | "to"> } {
  const range = resolveReportRange(input, todayIn(timeZone, opts.now), { defaultDays: opts.defaultDays ?? DEFAULT_REPORT_DAYS, maxDays: Number.MAX_SAFE_INTEGER });
  const { start, endExclusive } = zonedRangeBounds(range, timeZone);
  return { from: start, to: new Date(endExclusive.getTime() - 1), days: { from: range.from, to: range.to } };
}
