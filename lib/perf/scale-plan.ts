/**
 * PERF-002 (`14` §6): the synthetic scale data plan. Pure: no database, no
 * clock, no randomness except the seeded generator passed in, so the same
 * options always give the same rows. `prisma/seed-scale.ts` writes them.
 *
 * Money is worked in whole kobo (integers) and handed to Prisma as decimal
 * strings; the day summary JSON keeps the naira numbers the app already
 * stores there (`lib/station/day.ts` DaySummary).
 */
import type { DaySummary, TankLine } from "@/lib/station/day";

export type Product = "PMS" | "AGO" | "DPK";
export type TenderMethodName = "CASH" | "POS" | "TRANSFER" | "CLIENT_ACCOUNT" | "VOUCHER" | "CREDIT_SALE";
export type SeededDayStatus = "SUBMITTED" | "UNDER_REVIEW" | "APPROVED" | "LOCKED";

export type ScaleOptions = {
  tenants: number;
  stationsPerTenant: number;
  days: number;
  tendersPerDay: number;
  /** Last business date seeded (YYYY-MM-DD). Today is left unopened for the morning-rush scenario. */
  endDate: string;
  seed: number;
  /** Every synthetic tenant slug starts with this; purge only touches these. */
  prefix: string;
  products: Product[];
};

/** Named sizes. `year1` is one tenth of the `14` §2 year-1 station count, so a staging box can hold it. */
export const SCALE_PROFILES = {
  ci: { tenants: 2, stationsPerTenant: 3, days: 14, tendersPerDay: 10 },
  dev: { tenants: 5, stationsPerTenant: 10, days: 30, tendersPerDay: 40 },
  staging: { tenants: 30, stationsPerTenant: 10, days: 90, tendersPerDay: 40 },
  year1: { tenants: 150, stationsPerTenant: 10, days: 90, tendersPerDay: 40 },
} as const satisfies Record<string, Pick<ScaleOptions, "tenants" | "stationsPerTenant" | "days" | "tendersPerDay">>;
export type ScaleProfile = keyof typeof SCALE_PROFILES;

export const DEFAULT_PREFIX = "perf-";
export const SYNTHETIC_EMAIL_DOMAIN = "opstrack.test";
const LIMITS = { tenants: 2000, stationsPerTenant: 200, days: 400, tendersPerDay: 200 };

/** Synthetic slugs must stay valid tenant slugs (lowercase, digits, dashes). */
const PREFIX_RE = /^[a-z][a-z0-9-]{1,15}-$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// --- Seeded randomness --------------------------------------------------------

export type Rng = () => number;

/** mulberry32: small, fast, good enough for test data. Returns [0, 1). */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A child seed for one tenant/station/day, so changing one count does not reshuffle the rest. */
export function childSeed(seed: number, ...parts: number[]): number {
  let h = seed >>> 0;
  for (const p of parts) h = Math.imul(h ^ (p + 0x9e3779b9), 0x85ebca6b) >>> 0;
  return h;
}

const between = (rng: Rng, lo: number, hi: number) => lo + (hi - lo) * rng();
const intBetween = (rng: Rng, lo: number, hi: number) => Math.floor(between(rng, lo, hi + 1));

// --- Naming -------------------------------------------------------------------

const pad = (n: number, w: number) => String(n).padStart(w, "0");
export const tenantSlug = (prefix: string, i: number) => `${prefix}t${pad(i, 4)}`;
export const ownerEmail = (slug: string) => `owner@${slug}.${SYNTHETIC_EMAIL_DOMAIN}`;
export const stationCode = (i: number) => `S${pad(i, 3)}`;
export const isSyntheticSlug = (slug: string, prefix = DEFAULT_PREFIX) => slug.startsWith(prefix);

const STATES = ["Lagos", "Kano", "Kaduna", "Abuja FCT", "Rivers", "Oyo", "Ogun", "Enugu", "Katsina", "Bauchi"];

// --- Arguments ----------------------------------------------------------------

export type ScaleCommand = {
  mode: "seed" | "purge" | "dry-run" | "manifest";
  options: ScaleOptions;
  /** Must equal the database name in DATABASE_URL. */
  confirm?: string;
  /** Allow running against a database that already holds real (non-synthetic) tenants. */
  allowMixed: boolean;
  manifestPath?: string;
};

function todayInLagos(now: Date): string {
  // WAT is UTC+1 all year (no DST).
  return new Date(now.getTime() + 3_600_000).toISOString().slice(0, 10);
}

export function addDays(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** Business dates oldest first, ending at `endDate`. */
export function businessDates(endDate: string, days: number): string[] {
  return Array.from({ length: days }, (_, i) => addDays(endDate, i - days + 1));
}

function positiveInt(name: string, raw: string | undefined, max: number): number {
  const v = Number(raw);
  if (!Number.isInteger(v) || v < 1 || v > max) throw new Error(`--${name} must be a whole number from 1 to ${max}.`);
  return v;
}

/** Parse `seed-scale` arguments. `now` is passed in so the default end date is testable. */
export function parseScaleArgs(argv: string[], now = new Date()): ScaleCommand {
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) throw new Error(`Unexpected argument "${a}".`);
    const [key, inline] = a.slice(2).split("=", 2);
    if (inline !== undefined) flags.set(key, inline);
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--")) flags.set(key, argv[++i]);
    else flags.set(key, true);
  }
  const known = new Set(["profile", "tenants", "stations", "days", "tenders", "end-date", "seed", "prefix", "products", "confirm", "allow-mixed", "purge", "dry-run", "manifest", "manifest-only"]);
  for (const k of flags.keys()) if (!known.has(k)) throw new Error(`Unknown option --${k}.`);
  const str = (k: string) => {
    const v = flags.get(k);
    if (v === true) throw new Error(`--${k} needs a value.`);
    return v;
  };

  const profileName = (str("profile") ?? "dev") as ScaleProfile;
  const profile = SCALE_PROFILES[profileName];
  if (!profile) throw new Error(`Unknown profile "${profileName}" (use ${Object.keys(SCALE_PROFILES).join(", ")}).`);

  const prefix = str("prefix") ?? DEFAULT_PREFIX;
  if (!PREFIX_RE.test(prefix)) throw new Error(`--prefix must look like "perf-" (lowercase, ends with a dash).`);
  const endDate = str("end-date") ?? addDays(todayInLagos(now), -1);
  if (!DAY_RE.test(endDate) || Number.isNaN(Date.parse(endDate))) throw new Error(`--end-date must be YYYY-MM-DD.`);
  const products = (str("products") ?? "PMS,AGO,DPK").split(",").map((p) => p.trim().toUpperCase());
  for (const p of products) if (!["PMS", "AGO", "DPK"].includes(p)) throw new Error(`Unknown product "${p}" (use PMS, AGO, DPK).`);
  if (!products.length) throw new Error("--products needs at least one product.");

  const options: ScaleOptions = {
    tenants: str("tenants") ? positiveInt("tenants", str("tenants"), LIMITS.tenants) : profile.tenants,
    stationsPerTenant: str("stations") ? positiveInt("stations", str("stations"), LIMITS.stationsPerTenant) : profile.stationsPerTenant,
    days: str("days") ? positiveInt("days", str("days"), LIMITS.days) : profile.days,
    tendersPerDay: str("tenders") ? positiveInt("tenders", str("tenders"), LIMITS.tendersPerDay) : profile.tendersPerDay,
    endDate,
    seed: str("seed") ? positiveInt("seed", str("seed"), 2 ** 31) : 20261224,
    prefix,
    products: [...new Set(products)] as Product[],
  };

  const modes = (["purge", "dry-run", "manifest-only"] as const).filter((m) => flags.has(m));
  if (modes.length > 1) throw new Error(`Choose one of --purge, --dry-run, --manifest-only.`);
  const mode = modes[0] === "purge" ? "purge" : modes[0] === "dry-run" ? "dry-run" : modes[0] === "manifest-only" ? "manifest" : "seed";
  return { mode, options, confirm: str("confirm"), allowMixed: flags.has("allow-mixed"), manifestPath: str("manifest") };
}

// --- Sizes --------------------------------------------------------------------

export function estimateRows(o: ScaleOptions) {
  const stations = o.tenants * o.stationsPerTenant;
  const stationDays = stations * o.days;
  return {
    tenants: o.tenants,
    users: o.tenants,
    stations,
    tanks: stations * o.products.length,
    stationDays,
    tenders: stationDays * o.tendersPerDay,
    salesLogs: stationDays * o.products.length,
    kpiStationDays: stationDays * o.products.length,
    kpiTenantDays: o.tenants * o.days,
  };
}

// --- Station and day plans ----------------------------------------------------

export type StationPlan = {
  code: string;
  name: string;
  state: string;
  /** Price per litre in kobo, per product. */
  priceKobo: Record<Product, number>;
  /** Average litres sold per day, per product. */
  baseLitres: Record<Product, number>;
  tankCapacity: Record<Product, number>;
};

const BASE_PRICE_NAIRA: Record<Product, [number, number]> = { PMS: [900, 1050], AGO: [1150, 1350], DPK: [1200, 1450] };
const BASE_LITRES: Record<Product, [number, number]> = { PMS: [3000, 12000], AGO: [800, 4000], DPK: [150, 1000] };
const CAPACITY: Record<Product, number> = { PMS: 45000, AGO: 33000, DPK: 15000 };

export function planStation(o: ScaleOptions, tenantIndex: number, stationIndex: number): StationPlan {
  const rng = seededRng(childSeed(o.seed, tenantIndex, stationIndex));
  const priceKobo = {} as Record<Product, number>;
  const baseLitres = {} as Record<Product, number>;
  const tankCapacity = {} as Record<Product, number>;
  for (const p of o.products) {
    priceKobo[p] = intBetween(rng, BASE_PRICE_NAIRA[p][0], BASE_PRICE_NAIRA[p][1]) * 100;
    baseLitres[p] = intBetween(rng, BASE_LITRES[p][0], BASE_LITRES[p][1]);
    tankCapacity[p] = CAPACITY[p];
  }
  return {
    code: stationCode(stationIndex),
    name: `Synthetic Station ${pad(stationIndex, 3)}`,
    state: STATES[(tenantIndex + stationIndex) % STATES.length],
    priceKobo,
    baseLitres,
    tankCapacity,
  };
}

/**
 * Status by age: the last two days wait for review, the last fortnight is
 * approved, older days are locked (approved days lock after N days, STN-001).
 */
export function dayStatusFor(daysAgo: number, rng: Rng): SeededDayStatus {
  if (daysAgo === 0) return rng() < 0.6 ? "SUBMITTED" : "UNDER_REVIEW";
  if (daysAgo === 1) return rng() < 0.3 ? "UNDER_REVIEW" : "APPROVED";
  return daysAgo <= 14 ? "APPROVED" : "LOCKED";
}

export type PlannedSale = { product: Product; litres: number; priceKobo: number; amountKobo: number; posKobo: number; transferKobo: number };
export type PlannedTender = { method: TenderMethodName; amountKobo: number };
export type KpiStationRow = { productType: Product; litresSold: number; salesAmount: number; dipMinusMeter: number };
export type DayPlan = {
  businessDate: string;
  status: SeededDayStatus;
  sales: PlannedSale[];
  tenders: PlannedTender[];
  summary: DaySummary;
  kpi: KpiStationRow[];
  /** Totals the tenant-day read model needs (naira). */
  totals: { litres: number; amount: number; expectedCash: number; tendered: number; shortOver: number };
};

/** Tender mix by value. Cash leads; client accounts and vouchers are a sliver. */
const TENDER_MIX: Array<[TenderMethodName, number]> = [
  ["CASH", 0.45],
  ["POS", 0.3],
  ["TRANSFER", 0.2],
  ["CLIENT_ACCOUNT", 0.03],
  ["VOUCHER", 0.01],
  ["CREDIT_SALE", 0.01],
];

const r2 = (v: number) => Math.round(v * 100) / 100;
const naira = (kobo: number) => kobo / 100;
/** Kobo as a decimal string for Prisma (no float rounding on the way in). */
export function koboToDecimal(kobo: number): string {
  const sign = kobo < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(kobo));
  return `${sign}${Math.floor(abs / 100)}.${pad(abs % 100, 2)}`;
}

/** Split `total` into `parts` positive integers that add up exactly to `total`. */
export function splitInteger(total: number, parts: number, rng: Rng): number[] {
  if (parts <= 0) return [];
  if (total <= 0) return Array(parts).fill(0);
  const weights = Array.from({ length: parts }, () => 0.5 + rng());
  const sum = weights.reduce((a, b) => a + b, 0);
  const out = weights.map((w) => Math.floor((total * w) / sum));
  let rest = total - out.reduce((a, b) => a + b, 0);
  for (let i = 0; rest > 0; i = (i + 1) % parts, rest--) out[i]++;
  return out;
}

export function planDay(o: ScaleOptions, station: StationPlan, tankIds: Record<Product, string>, seed: number, businessDate: string, daysAgo: number): DayPlan {
  const rng = seededRng(seed);
  const status = dayStatusFor(daysAgo, rng);
  const weekday = new Date(`${businessDate}T00:00:00Z`).getUTCDay();
  const weekFactor = weekday === 0 ? 0.75 : weekday === 6 ? 0.9 : 1;

  const sales: PlannedSale[] = o.products.map((product) => {
    const litres = Math.max(1, Math.round(station.baseLitres[product] * weekFactor * between(rng, 0.8, 1.2)));
    const amountKobo = litres * station.priceKobo[product];
    const posKobo = Math.round(amountKobo * between(rng, 0.2, 0.4));
    const transferKobo = Math.round(amountKobo * between(rng, 0.1, 0.3));
    return { product, litres, priceKobo: station.priceKobo[product], amountKobo, posKobo, transferKobo };
  });
  const salesKobo = sales.reduce((a, s) => a + s.amountKobo, 0);
  const posKobo = sales.reduce((a, s) => a + s.posKobo, 0);
  const transferKobo = sales.reduce((a, s) => a + s.transferKobo, 0);

  // Most days balance to within ₦500; one in ten is short by up to 1%.
  const gapKobo = rng() < 0.1 ? -Math.round(salesKobo * between(rng, 0.001, 0.01)) : intBetween(rng, -50000, 50000);
  const tenderedKobo = Math.max(0, salesKobo + gapKobo);

  // Each method gets at least one tender when there are enough to go round.
  const methods = TENDER_MIX.slice(0, Math.min(TENDER_MIX.length, o.tendersPerDay));
  const counts = methods.map(() => 1);
  for (let left = o.tendersPerDay - counts.length; left > 0; left--) {
    const x = rng();
    let acc = 0;
    let idx = 0;
    for (; idx < methods.length - 1; idx++) {
      acc += methods[idx][1];
      if (x < acc) break;
    }
    counts[idx]++;
  }
  const shareSum = methods.reduce((a, m) => a + m[1], 0);
  const byMethodKobo = methods.map(([, share]) => Math.round((tenderedKobo * share) / shareSum));
  // The last method takes the rounding so the tenders add up to the day exactly.
  byMethodKobo[methods.length - 1] = tenderedKobo - byMethodKobo.slice(0, -1).reduce((a, b) => a + b, 0);
  const tenders: PlannedTender[] = methods.flatMap(([method], i) =>
    splitInteger(byMethodKobo[i], counts[i], rng).map((amountKobo) => ({ method, amountKobo })),
  );

  const tanks: TankLine[] = sales.map((s) => {
    const meterLitres = s.litres;
    const dipMinusMeter = r2(-s.litres * between(rng, 0, 0.004));
    return {
      tankId: tankIds[s.product],
      name: `${s.product} Tank 1`,
      product: s.product,
      litresSold: s.litres,
      closingLitres: Math.round(station.tankCapacity[s.product] * between(rng, 0.2, 0.8)),
      endOfDayClosed: true,
      needsClosing: false,
      meterLitres,
      dipMinusMeter,
    };
  });

  const byMethod: Partial<Record<TenderMethodName, number>> = {};
  for (const t of tenders) byMethod[t.method] = r2((byMethod[t.method] ?? 0) + naira(t.amountKobo));
  const expectedCashKobo = salesKobo - posKobo - transferKobo;
  const shortOver = r2(naira(tenderedKobo - salesKobo));
  const summary: DaySummary = {
    tanks,
    sales: {
      count: sales.length,
      litres: sales.reduce((a, s) => a + s.litres, 0),
      amount: naira(salesKobo),
      byProduct: Object.fromEntries(sales.map((s) => [s.product, { litres: s.litres, amount: naira(s.amountKobo) }])),
    },
    payments: { pos: naira(posKobo), transfer: naira(transferKobo), credit: 0, pending: 0, rejected: 0 },
    pendingSales: 0,
    expectedCash: naira(expectedCashKobo),
    meters: { litres: tanks.reduce((a, t) => a + t.meterLitres, 0), openShifts: [], byTank: Object.fromEntries(tanks.map((t) => [t.tankId, t.meterLitres])) },
    tenders: { count: tenders.length, total: naira(tenderedKobo), byMethod, shortOver },
    computedAt: `${businessDate}T20:30:00.000Z`,
  };

  // Same rows the DM-008 projector derives from the summary (lib/read-models/kpi.ts productRows).
  const kpi: KpiStationRow[] = sales.map((s, i) => ({ productType: s.product, litresSold: s.litres, salesAmount: naira(s.amountKobo), dipMinusMeter: tanks[i].dipMinusMeter }));
  return {
    businessDate,
    status,
    sales,
    tenders,
    summary,
    kpi,
    totals: { litres: summary.sales.litres, amount: naira(salesKobo), expectedCash: naira(expectedCashKobo), tendered: naira(tenderedKobo), shortOver },
  };
}

/** Tenant-day roll-up, as `projectTenantDay` computes it. */
export function rollUpTenantDay(days: Array<Pick<DayPlan, "status" | "totals">>) {
  const t = { litresSold: 0, salesAmount: 0, expectedCash: 0, tendered: 0, shortOver: 0 };
  for (const d of days) {
    t.litresSold += d.totals.litres;
    t.salesAmount += d.totals.amount;
    t.expectedCash += d.totals.expectedCash;
    t.tendered += d.totals.tendered;
    t.shortOver += d.totals.shortOver;
  }
  return {
    litresSold: r2(t.litresSold),
    salesAmount: r2(t.salesAmount),
    expectedCash: r2(t.expectedCash),
    tendered: r2(t.tendered),
    shortOver: r2(t.shortOver),
    stationsReporting: days.length,
    stationsApproved: days.filter((d) => d.status === "APPROVED" || d.status === "LOCKED").length,
    exceptionsRaised: 0,
  };
}

// --- Manifest (read by the k6 scenarios) ---------------------------------------

export type ScaleManifest = {
  version: 1;
  prefix: string;
  /** First business date the scenarios may open (the day after the last seeded one). */
  nextBusinessDate: string;
  tenants: Array<{ slug: string; ownerEmail: string; stations: Array<{ id: string; code: string }> }>;
};
