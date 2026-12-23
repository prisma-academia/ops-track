import { addDays, type BusinessDate } from "./time";

/**
 * INV-004 (US-5.5, AX-4): days of cover and a reorder suggestion for a tank.
 * Pure: the worker passes in the sales history and the tank's level.
 *
 * Method (statistical, explainable; an ETS model can replace it later):
 *   level    = average litres sold per trading day over the window
 *   weekday  = average on that weekday ÷ level (needs 2+ samples, else 1),
 *              clamped to 0.5–1.8 and normalised so the seven average 1
 *   cover    = walk forward a day at a time from today, taking level × factor,
 *              until the tank (book litres) runs out
 *   order by = run-out day − lead time − safety days
 *   order    = room in the tank when the delivery would land, in whole 1,000 L
 */

export type ForecastSettings = { windowDays: number; leadDays: number; safetyDays: number; soonDays: number; horizonDays: number; roundTo: number };
export const FORECAST_DEFAULTS: ForecastSettings = { windowDays: 28, leadDays: 2, safetyDays: 1, soonDays: 3, horizonDays: 120, roundTo: 1000 };

export type Urgency = "HIGH" | "LOW" | "NONE" | "NO_DATA";

export type ForecastInput = {
  /** Litres sold per business date (days with no row and not in tradingDays count as closed). */
  sales: Map<BusinessDate, number>;
  /** Days the station traded (had any sale), within the window. */
  tradingDays: BusinessDate[];
  today: BusinessDate;
  currentLiters: number;
  capacity: number;
  product: string;
  tankName: string;
  settings?: Partial<ForecastSettings>;
};

export type ForecastResult = {
  sampleDays: number;
  avgDailyLitres: number;
  /** Monday first. */
  weekdayFactors: number[];
  daysOfCover: number | null;
  runOutAt: BusinessDate | null;
  orderBy: BusinessDate | null;
  reorderLitres: number | null;
  urgency: Urgency;
  basis: string;
};

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const r2 = (v: number) => Math.round(v * 100) / 100;
const L = (v: number) => `${Math.round(v).toLocaleString("en-NG")} L`;

/** 0 = Monday … 6 = Sunday. */
export function weekdayOf(day: BusinessDate): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

const pretty = (day: BusinessDate) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export function weekdayFactors(sales: Map<BusinessDate, number>, tradingDays: BusinessDate[], level: number): number[] {
  if (!(level > 0)) return [1, 1, 1, 1, 1, 1, 1];
  const sums = Array(7).fill(0) as number[];
  const counts = Array(7).fill(0) as number[];
  for (const d of tradingDays) {
    const w = weekdayOf(d);
    sums[w] += sales.get(d) ?? 0;
    counts[w]++;
  }
  const raw = sums.map((s, w) => (counts[w] >= 2 ? Math.min(1.8, Math.max(0.5, s / counts[w] / level)) : 1));
  const mean = raw.reduce((a, b) => a + b, 0) / 7;
  return raw.map((f) => r2(f / mean));
}

export function forecastTank(input: ForecastInput): ForecastResult {
  const s = { ...FORECAST_DEFAULTS, ...input.settings };
  const days = input.tradingDays;
  const total = days.reduce((sum, d) => sum + (input.sales.get(d) ?? 0), 0);
  const level = days.length ? total / days.length : 0;
  const factors = weekdayFactors(input.sales, days, level);
  const current = Math.max(0, input.currentLiters);

  if (days.length < 3 || !(level > 0)) {
    return {
      sampleDays: days.length,
      avgDailyLitres: r2(level),
      weekdayFactors: factors,
      daysOfCover: null,
      runOutAt: null,
      orderBy: null,
      reorderLitres: null,
      urgency: "NO_DATA",
      basis: `Not enough sales to forecast ${input.tankName}: ${days.length} trading day${days.length === 1 ? "" : "s"} with ${input.product} sales in the last ${s.windowDays} days (3 needed).`,
    };
  }

  const demandOn = (d: number) => level * factors[weekdayOf(addDays(input.today, d))];
  // Days of cover: walk forward until the book runs out.
  let remaining = current;
  let cover: number | null = null;
  for (let d = 0; d < s.horizonDays; d++) {
    const dem = demandOn(d);
    if (remaining <= dem) {
      cover = d + (dem > 0 ? remaining / dem : 0);
      break;
    }
    remaining -= dem;
  }
  const coverDays = cover ?? s.horizonDays;
  const runOutAt = cover === null ? null : addDays(input.today, Math.floor(coverDays));
  const slack = coverDays - s.leadDays - s.safetyDays;
  const orderBy = addDays(input.today, Math.max(0, Math.floor(slack)));
  const urgency: Urgency = slack <= 0 ? "HIGH" : slack <= s.soonDays ? "LOW" : "NONE";

  // Stock in the tank when a delivery ordered on the order-by day lands.
  const arrival = Math.max(0, Math.floor(slack)) + s.leadDays;
  let atArrival = current;
  for (let d = 0; d < arrival; d++) atArrival = Math.max(0, atArrival - demandOn(d));
  const room = Math.max(0, input.capacity - atArrival);
  const reorder = Math.floor(room / s.roundTo) * s.roundTo;

  const peak = factors.indexOf(Math.max(...factors));
  const low = factors.indexOf(Math.min(...factors));
  const season =
    factors[peak] >= 1.1 || factors[low] <= 0.9
      ? ` ${WEEKDAYS[peak]}s run ${Math.round((factors[peak] - 1) * 100)}% above average${factors[low] <= 0.9 ? ` and ${WEEKDAYS[low]}s ${Math.round((1 - factors[low]) * 100)}% below` : ""}.`
      : " Sales are about the same every weekday.";
  const coverText =
    cover === null
      ? `${L(current)} in the tank lasts beyond ${s.horizonDays} days at this rate.`
      : `${L(current)} in the tank (book level) covers about ${r2(coverDays)} day${r2(coverDays) === 1 ? "" : "s"}, so it runs dry around ${pretty(runOutAt!)}.`;
  const orderText =
    urgency === "HIGH"
      ? ` Order now: with a ${s.leadDays}-day lead time and ${s.safetyDays} day of safety stock it is already late.`
      : ` Order by ${pretty(orderBy)} (${s.leadDays}-day lead time plus ${s.safetyDays} day of safety stock).`;
  const qtyText = reorder > 0 ? ` About ${L(reorder)} fills it to its ${L(input.capacity)} capacity when the delivery lands.` : " The tank will still be nearly full when a delivery could land.";

  return {
    sampleDays: days.length,
    avgDailyLitres: r2(level),
    weekdayFactors: factors,
    daysOfCover: r2(coverDays),
    runOutAt,
    orderBy,
    reorderLitres: reorder,
    urgency,
    basis: `Average ${L(level)} of ${input.product} a trading day over the last ${s.windowDays} days (${days.length} trading days).${season} ${coverText}${orderText}${qtyText}`,
  };
}
