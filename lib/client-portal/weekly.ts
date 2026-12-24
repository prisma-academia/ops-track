// Pure: the client portal weekly figures (UX-007 / UX-008).
import { addDays, businessDateOf } from "@/lib/shared/time";

const DAY_LABELS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

/** A dispensed fill, as the weekly figures need it. */
export type FillLike = { liters: number | string | null; totalAmount: number | string | null; at: Date | string };

export type WeekTotals = { fills: number; liters: number; spend: number };

/** Week-on-week change: a whole percentage, "new" (nothing the week before), or "none" (nothing either week). */
export type WeekChange = { kind: "pct"; pct: number } | { kind: "new" } | { kind: "none" };

export type WeeklyActivity = {
  /** The last 7 calendar days in the tenant time zone, oldest first, today last. */
  days: { date: string; day: string; liters: number; heightPercent: number; isPeak: boolean }[];
  thisWeek: WeekTotals;
  lastWeek: WeekTotals;
  fillsChange: WeekChange;
  spendChange: WeekChange;
};

export function weekChange(curr: number, prev: number): WeekChange {
  if (prev === 0) return curr > 0 ? { kind: "new" } : { kind: "none" };
  return { kind: "pct", pct: Math.round(((curr - prev) / prev) * 100) };
}

/**
 * UX-007 / UX-008: the client portal's weekly figures from real fills. Days
 * are calendar days in the tenant time zone, worked out on the server, so the
 * server and the browser show the same bars. Before, the browser's clock
 * zone set the buckets, an empty week showed made-up bar heights, and the
 * cards had fixed "+18%" / "+10%" pills. "This week" is the last 7 days
 * including today; "last week" is the 7 days before that.
 */
export function weeklyActivity(fills: FillLike[] | null | undefined, now: Date, timeZone: string): WeeklyActivity {
  const today = businessDateOf(now, timeZone);
  const dates = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const firstThisWeek = dates[0];
  const firstLastWeek = addDays(today, -13);
  const perDay = new Map<string, number>(dates.map((d) => [d, 0]));
  const thisWeek: WeekTotals = { fills: 0, liters: 0, spend: 0 };
  const lastWeek: WeekTotals = { fills: 0, liters: 0, spend: 0 };
  for (const f of fills ?? []) {
    const at = f.at instanceof Date ? f.at : new Date(f.at);
    if (Number.isNaN(at.getTime())) continue;
    const day = businessDateOf(at, timeZone);
    if (day > today || day < firstLastWeek) continue;
    const liters = Number(f.liters) || 0;
    const bucket = day >= firstThisWeek ? thisWeek : lastWeek;
    bucket.fills += 1;
    bucket.liters += liters;
    bucket.spend += Number(f.totalAmount) || 0;
    if (perDay.has(day)) perDay.set(day, (perDay.get(day) ?? 0) + liters);
  }
  const maxVal = Math.max(...perDay.values());
  const peak = maxVal > 0 ? dates.find((d) => perDay.get(d) === maxVal) : undefined;
  return {
    days: dates.map((date) => {
      const liters = perDay.get(date) ?? 0;
      return {
        date,
        day: DAY_LABELS[new Date(`${date}T00:00:00Z`).getUTCDay()],
        liters,
        // A quiet day keeps a small stub so the chart still reads as seven days.
        heightPercent: liters > 0 ? Math.max(16, Math.round((liters / maxVal) * 100)) : 4,
        isPeak: date === peak,
      };
    }),
    thisWeek,
    lastWeek,
    fillsChange: weekChange(thisWeek.fills, lastWeek.fills),
    spendChange: weekChange(thisWeek.spend, lastWeek.spend),
  };
}

/** No fills at all (tests, or before the weekly query has run). */
export const EMPTY_WEEKLY_ACTIVITY = (now: Date, timeZone: string) => weeklyActivity([], now, timeZone);
