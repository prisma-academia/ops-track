import { DomainError } from "@/lib/api/domain-error";
import { addDays, assertBusinessDate, businessDateOf, type BusinessDate } from "@/lib/shared/time";

/**
 * STN-013: the arithmetic of the generator power log, kept free of the
 * database so it can be tested on its own.
 */

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Burning more than this much above the expected litres per hour is flagged. */
export const BURN_FLAG_RATIO = 1.15;
/** A run still open after this many hours is flagged (someone forgot to stop it). */
export const OPEN_RUN_FLAG_HOURS = 24;

/**
 * Hours of one run: the hour-meter difference when both readings are there,
 * else clock time. The meter can't show (much) more than the clock allows.
 */
export function runHours(input: { startedAt: Date; endedAt: Date; hourMeterStart: number | null; hourMeterEnd: number | null; maxHours: number }) {
  const clock = (input.endedAt.getTime() - input.startedAt.getTime()) / 3_600_000;
  if (!(clock > 0)) throw new DomainError(400, "validation_error", "The stop time must be after the start time.");
  if (clock > input.maxHours) throw new DomainError(400, "validation_error", `That run is ${Math.round(clock)} hours long. Check the dates (a run of more than ${input.maxHours} hours is almost always a typo).`);
  if (input.hourMeterStart !== null && input.hourMeterEnd !== null) {
    const metered = input.hourMeterEnd - input.hourMeterStart;
    if (metered < 0) throw new DomainError(400, "validation_error", "The closing meter reading is below the opening one.");
    // Allow a quarter of an hour and 5% for readings rounded on a mechanical meter.
    if (metered > clock * 1.05 + 0.25) throw new DomainError(400, "validation_error", `The meter shows ${r2(metered)} hours but only ${r2(clock)} hours passed between start and stop. Check the readings or the times.`);
    return { hours: r2(metered), fromMeter: true };
  }
  return { hours: r2(clock), fromMeter: false };
}

/** First and last business date of a YYYY-MM month. */
export function monthDays(month: string): { first: BusinessDate; last: BusinessDate } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new DomainError(400, "validation_error", "Use a YYYY-MM month.");
  const first = assertBusinessDate(`${month}-01`);
  const [y, m] = month.split("-").map(Number);
  const next = assertBusinessDate(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`);
  return { first, last: addDays(next, -1) };
}

/** The YYYY-MM month before `month`. */
export function previousMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/**
 * STN-013: change against the month before, as a % of the earlier figure.
 * Null when there is nothing to compare with (no earlier figure, or it was 0).
 */
export function monthChangePct(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

type GenIn = { id: string; name: string; status: "ACTIVE" | "RETIRED"; expectedLitresPerHour: number | null };
type LogIn = { generatorId: string; kind: "RUN" | "REFUEL" | "READING"; startedAt: Date; endedAt: Date | null; hours: number | null; reason: string | null; litres: number | null; amount: number | null };

export type GeneratorMonth = {
  generatorId: string;
  name: string;
  status: "ACTIVE" | "RETIRED";
  runs: number;
  openRuns: number;
  hours: number;
  outageHours: number;
  refuels: number;
  litres: number;
  /** Litres put in with no cost recorded. */
  uncostedLitres: number;
  cost: number;
  litresPerHour: number | null;
  expectedLitresPerHour: number | null;
  costPerHour: number | null;
  flags: string[];
};

export type MonthFigures = {
  generators: GeneratorMonth[];
  totals: { runs: number; hours: number; outageHours: number; outageDays: number; litres: number; cost: number; litresSold: number; costPerLitreSold: number | null };
};

/**
 * One station's month. Litres per hour is fuel put in over hours run in the
 * month: an approximation (the tank's level at month start and end is not
 * known), good enough to spot a generator burning far more than it should.
 */
export function generatorMonthFigures(input: { generators: GenIn[]; logs: LogIn[]; litresSold: number; timeZone: string; now?: Date }): MonthFigures {
  const now = input.now ?? new Date();
  const outageDays = new Set<string>();
  const gens = input.generators
    .map((g): GeneratorMonth => {
      const mine = input.logs.filter((l) => l.generatorId === g.id);
      const runs = mine.filter((l) => l.kind === "RUN");
      const closed = runs.filter((l) => l.endedAt);
      const open = runs.filter((l) => !l.endedAt);
      const refuels = mine.filter((l) => l.kind === "REFUEL");
      const hours = r2(closed.reduce((s, l) => s + (l.hours ?? 0), 0));
      const outage = closed.filter((l) => l.reason === "GRID_OUTAGE");
      for (const l of runs.filter((x) => x.reason === "GRID_OUTAGE")) outageDays.add(businessDateOf(l.startedAt, input.timeZone));
      const litres = r2(refuels.reduce((s, l) => s + (l.litres ?? 0), 0));
      const uncostedLitres = r2(refuels.filter((l) => l.amount === null).reduce((s, l) => s + (l.litres ?? 0), 0));
      const cost = r2(refuels.reduce((s, l) => s + (l.amount ?? 0), 0));
      const litresPerHour = hours > 0 && litres > 0 ? r2(litres / hours) : null;
      const flags: string[] = [];
      if (litresPerHour !== null && g.expectedLitresPerHour && litresPerHour > g.expectedLitresPerHour * BURN_FLAG_RATIO) {
        flags.push(`Burning ${Math.round((litresPerHour / g.expectedLitresPerHour - 1) * 100)}% more than the expected ${g.expectedLitresPerHour} L/h`);
      }
      if (litres > 0 && hours === 0) flags.push("Fuel put in but no hours logged");
      if (hours > 0 && litres === 0) flags.push("Hours logged but no refuel");
      if (uncostedLitres > 0) flags.push(`${uncostedLitres} L with no cost recorded`);
      for (const l of open) {
        const h = (now.getTime() - l.startedAt.getTime()) / 3_600_000;
        if (h > OPEN_RUN_FLAG_HOURS) flags.push(`A run has been open for ${Math.round(h)} hours: stop it with the right time`);
      }
      return {
        generatorId: g.id,
        name: g.name,
        status: g.status,
        runs: runs.length,
        openRuns: open.length,
        hours,
        outageHours: r2(outage.reduce((s, l) => s + (l.hours ?? 0), 0)),
        refuels: refuels.length,
        litres,
        uncostedLitres,
        cost,
        litresPerHour,
        expectedLitresPerHour: g.expectedLitresPerHour,
        costPerHour: hours > 0 && cost > 0 ? r2(cost / hours) : null,
        flags,
      };
    })
    // Retired generators only show when they did something this month.
    .filter((g) => g.status === "ACTIVE" || g.runs || g.refuels);
  const cost = r2(gens.reduce((s, g) => s + g.cost, 0));
  return {
    generators: gens,
    totals: {
      runs: gens.reduce((s, g) => s + g.runs, 0),
      hours: r2(gens.reduce((s, g) => s + g.hours, 0)),
      outageHours: r2(gens.reduce((s, g) => s + g.outageHours, 0)),
      outageDays: outageDays.size,
      litres: r2(gens.reduce((s, g) => s + g.litres, 0)),
      cost,
      litresSold: r2(input.litresSold),
      costPerLitreSold: input.litresSold > 0 ? r3(cost / input.litresSold) : null,
    },
  };
}

/** One CSV cell; a leading = + - @ would run as a formula in a spreadsheet. */
export function csvCell(v: unknown) {
  const s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
  const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
