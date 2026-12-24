/**
 * D-04 demo seed: small pure helpers (seeded randomness, Nigerian phone
 * numbers, dates in Lagos time, strapping charts). No database access.
 */
import { childSeed, seededRng, type Rng } from "../../lib/perf/scale-plan";
import { litresAt, type StrappingPoint } from "../../lib/station/strapping";
import { HOLIDAYS, PRICE_MOVES, START_PRICE, type Person, type Product } from "./data";

export { childSeed, seededRng, type Rng };

export const between = (rng: Rng, lo: number, hi: number) => lo + (hi - lo) * rng();
export const intBetween = (rng: Rng, lo: number, hi: number) => Math.floor(between(rng, lo, hi + 1));
export const pick = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length)];
export const chance = (rng: Rng, p: number) => rng() < p;
export const r2 = (n: number) => Math.round(n * 100) / 100;
export const money = (n: number) => r2(n).toFixed(2);

/** Roughly normal noise (sum of uniforms), mean 0, sd ≈ 1. */
export function gauss(rng: Rng): number {
  let s = 0;
  for (let i = 0; i < 6; i++) s += rng();
  return (s - 3) / 0.7071;
}

const PREFIXES = ["803", "806", "810", "813", "814", "816", "703", "706", "802", "808", "812", "701", "708", "902", "903", "906", "907", "905"];

/** A Nigerian mobile number in +234 form (+23480…, +23481…, +23470…, +23490…). */
export function phone(rng: Rng): string {
  let rest = "";
  for (let i = 0; i < 7; i++) rest += String(intBetween(rng, 0, 9));
  return `+234${pick(rng, PREFIXES)}${rest}`;
}

export const fullName = (p: Person) => [p.first, p.other, p.last].filter(Boolean).join(" ");
export const emailLocal = (p: Person) => `${p.first}.${p.last}`.toLowerCase().replace(/[^a-z.]/g, "");

// ── Dates (Africa/Lagos is UTC+1 all year, no daylight saving) ──────────────

export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const dbDate = (day: string) => new Date(`${day}T00:00:00Z`);
/** A local Lagos time on a business date, as a Date. */
export const at = (day: string, hh: number, mm = 0) => new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), hh - 1, mm));
export const lagosToday = (now = new Date()) => new Date(now.getTime() + 3_600_000).toISOString().slice(0, 10);
export const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
export const ymd = (day: string) => day.replaceAll("-", "");

/** Demand swing for a date: weekly pattern, month-end salaries, public holidays and the run-up to them. */
export function demandFactor(day: string, product: Product): number {
  const wd = weekday(day);
  let f = [0.82, 1.0, 0.98, 1.0, 1.03, 1.1, 1.06][wd];
  const dom = +day.slice(8, 10);
  if (dom >= 25 || dom <= 2) f *= 1.06;
  if (HOLIDAYS[day]) f *= product === "PMS" ? 0.72 : 0.6;
  else if (HOLIDAYS[addDays(day, 1)] || HOLIDAYS[addDays(day, 2)]) f *= product === "PMS" ? 1.22 : 1.05;
  // Festive travel from mid-December.
  const md = day.slice(5);
  if (md >= "12-15" && md <= "12-24") f *= product === "PMS" ? 1.15 : 1.04;
  if (product === "DPK" && md >= "11-15") f *= 1.12; // harmattan cooking demand
  if (product === "AGO" && wd === 0) f *= 0.7; // haulage rests on Sunday
  return f;
}

/** Kano pump price on day i of n; stations add their own offset. */
export function priceOn(product: Product, i: number, n: number): number {
  let p = START_PRICE[product];
  for (const [frac, delta] of PRICE_MOVES[product]) if (i >= Math.floor(frac * n)) p += delta;
  return p;
}

/** Days (indexes) on which the price changes. */
export function priceChangeDays(product: Product, n: number): number[] {
  return PRICE_MOVES[product].map(([frac]) => Math.floor(frac * n));
}

// ── Strapping charts ────────────────────────────────────────────────────────

/**
 * A horizontal cylinder (the usual underground tank) of the given capacity,
 * chart rows every 5 cm. Diameter by size: 250 cm up to 33,000 L, 270 cm
 * above.
 */
export function cylinderChart(capacity: number): { points: StrappingPoint[]; maxCm: number } {
  const diameter = capacity > 33000 ? 270 : capacity > 25000 ? 250 : 220;
  const r = diameter / 2;
  const lengthCm = (capacity * 1000) / (Math.PI * r * r);
  const vol = (h: number) => (lengthCm * (r * r * Math.acos((r - h) / r) - (r - h) * Math.sqrt(2 * r * h - h * h))) / 1000;
  const points: StrappingPoint[] = [[0, 0]];
  for (let h = 5; h < diameter; h += 5) points.push([h, Math.round(vol(h))]);
  points.push([diameter, capacity]);
  return { points, maxCm: diameter };
}

/** The dip (cm, one decimal) that reads closest to a volume, and the litres the chart gives for it. */
export function dipFor(points: StrappingPoint[], litres: number): { cm: number; litres: number } {
  const max = points[points.length - 1];
  const target = Math.max(0, Math.min(litres, max[1]));
  let lo = 0;
  let hi = max[0];
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (litresAt(points, mid) < target) lo = mid;
    else hi = mid;
  }
  const cm = Math.round(hi * 10) / 10;
  const clamped = Math.min(cm, max[0]);
  return { cm: clamped, litres: r2(litresAt(points, clamped)) };
}

/** A Poisson-distributed count (Knuth), for "about λ a day" events. */
export function poisson(rng: Rng, lambda: number): number {
  const limit = Math.exp(-lambda);
  let k = 0;
  let p = rng();
  while (p > limit) {
    k++;
    p *= rng();
  }
  return k;
}
