import { z } from "zod";
import { todayIn, zonedDayStart } from "@/lib/reports/date-range";

/**
 * DM-001: business dates (`09` §5). A business date is a calendar day
 * (`YYYY-MM-DD`) in the station's or tenant's time zone (default
 * Africa/Lagos), computed once at write time. New code computes it only here.
 *
 * Stored as Postgres `date`; Prisma reads that as a Date at UTC midnight, so
 * `toDbDate` / `fromDbDate` convert at the boundary.
 */

declare const brand: unique symbol;
export type BusinessDate = string & { readonly [brand]: "BusinessDate" };

export const DEFAULT_TIME_ZONE = "Africa/Lagos";

const SHAPE = /^\d{4}-\d{2}-\d{2}$/;

/** A valid calendar day (`2026-02-30` is not), or null. */
export function parseBusinessDate(value: string): BusinessDate | null {
  if (!SHAPE.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return null;
  return value as BusinessDate;
}

export function assertBusinessDate(value: string): BusinessDate {
  const d = parseBusinessDate(value);
  if (!d) throw new RangeError(`Not a calendar date (YYYY-MM-DD): "${value}"`);
  return d;
}

/** The business date a moment falls on in a time zone (UTC if the zone is invalid). */
export function businessDateOf(at: Date, timeZone: string = DEFAULT_TIME_ZONE): BusinessDate {
  return todayIn(timeZone, at) as BusinessDate;
}

/** [start, end) instants of a business date in a time zone; DST-safe. */
export function businessDayWindow(day: BusinessDate, timeZone: string = DEFAULT_TIME_ZONE): { start: Date; end: Date } {
  return { start: zonedDayStart(day, timeZone), end: zonedDayStart(addDays(day, 1), timeZone) };
}

export function addDays(day: BusinessDate, n: number): BusinessDate {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10) as BusinessDate;
}

/** Whole days from `a` to `b` (b − a). */
export function daysBetween(a: BusinessDate, b: BusinessDate): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** For a Prisma `@db.Date` column. */
export const toDbDate = (day: BusinessDate): Date => new Date(`${day}T00:00:00Z`);
export const fromDbDate = (d: Date): BusinessDate => d.toISOString().slice(0, 10) as BusinessDate;

/** zod: a `YYYY-MM-DD` calendar date. */
export const zBusinessDate = () =>
  z.string().transform((v, ctx): BusinessDate => {
    const d = parseBusinessDate(v.trim());
    if (!d) {
      ctx.addIssue({ code: "custom", message: "Date must be a calendar date (YYYY-MM-DD)" });
      return z.NEVER;
    }
    return d;
  });
