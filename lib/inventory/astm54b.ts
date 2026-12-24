/**
 * Q24 (INV-001, owner decision 2026-12-24): volume correction to 15 °C for
 * refined petroleum products, ASTM D1250 / API MPMS 11.1 (1980) Table 54B
 * ("generalized products", density at 15 °C in kg/m³).
 *
 * Loading tickets state litres at 15 °C; a station dips at the product's
 * temperature in the tank. Before a receipt is judged, the litres discharged
 * are brought to 15 °C:
 *
 *   litres at 15 °C = observed litres × VCF(t, ρ15)
 *
 * Table 54B formula:
 *
 *   α15 = K0 / ρ15² + K1 / ρ15           (transition zone: α15 = A + B / ρ15²)
 *   Δt  = t − 15
 *   VCF = exp(−α15 · Δt · (1 + 0.8 · α15 · Δt))
 *
 * Constants by density band (kg/m³ at 15 °C):
 *
 *   gasolines        653.0 ≤ ρ < 770.5   K0 = 346.4228   K1 = 0.4388
 *   transition zone  770.5 ≤ ρ < 787.5   A = −0.00336312  B = 2680.3206
 *   jet / kerosene   787.5 ≤ ρ < 838.5   K0 = 594.5418   K1 = 0
 *   fuel oils        838.5 ≤ ρ ≤ 1075.0  K0 = 186.9696   K1 = 0.4862
 *
 * VCF is rounded to 4 decimals as in the printed table. LPG is outside Table
 * 54B (it needs Table 54E / GPA TP-27), so it is never corrected here.
 * Pure; no I/O.
 */

export type Product = "PMS" | "AGO" | "DPK" | "LPG";

/** Typical density at 15 °C used when neither the ticket nor the dip gives one. */
export const TYPICAL_DENSITY15: Record<Exclude<Product, "LPG">, number> = { PMS: 740, AGO: 845, DPK: 800 };

export const DENSITY_MIN = 653;
export const DENSITY_MAX = 1075;
/** Temperatures a forecourt tank can plausibly read, °C. */
export const TEMP_MIN = -10;
export const TEMP_MAX = 60;

export type Band = "GASOLINE" | "TRANSITION" | "JET" | "FUEL_OIL";

export function bandFor(density15: number): Band {
  if (density15 < 770.5) return "GASOLINE";
  if (density15 < 787.5) return "TRANSITION";
  if (density15 < 838.5) return "JET";
  return "FUEL_OIL";
}

/** Thermal expansion coefficient at 15 °C (per °C), Table 54B. */
export function alpha15(density15: number): number {
  if (!(density15 >= DENSITY_MIN && density15 <= DENSITY_MAX)) {
    throw new RangeError(`Density ${density15} kg/m³ is outside ASTM Table 54B (${DENSITY_MIN}–${DENSITY_MAX}).`);
  }
  const d2 = density15 * density15;
  switch (bandFor(density15)) {
    case "GASOLINE":
      return 346.4228 / d2 + 0.4388 / density15;
    case "TRANSITION":
      return -0.00336312 + 2680.3206 / d2;
    case "JET":
      return 594.5418 / d2;
    case "FUEL_OIL":
      return 186.9696 / d2 + 0.4862 / density15;
  }
}

/** Volume correction factor from t °C to 15 °C (Table 54B), 4 decimals. */
export function vcf54B(temperatureC: number, density15: number): number {
  if (!(temperatureC >= TEMP_MIN && temperatureC <= TEMP_MAX)) {
    throw new RangeError(`Temperature ${temperatureC} °C is outside the range a tank can read (${TEMP_MIN} to ${TEMP_MAX}).`);
  }
  const a = alpha15(density15);
  const dt = temperatureC - 15;
  return Math.round(Math.exp(-a * dt * (1 + 0.8 * a * dt)) * 10_000) / 10_000;
}

export type Correction = {
  /** Litres as dipped. */
  observedLitres: number;
  /** Litres at 15 °C (same as observed when not corrected). */
  litres15: number;
  corrected: boolean;
  vcf: number | null;
  temperatureC: number | null;
  density15: number | null;
  densitySource: "DIP" | "TICKET" | "TYPICAL" | null;
  /** Why no correction was applied, when it wasn't. */
  note: string | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Correct observed litres to 15 °C. Without a temperature nothing is corrected
 * (the receipt is judged on the litres dipped, as before). Density comes from
 * the dip, then the loading ticket, then the product's typical figure.
 */
export function correctTo15(input: {
  observedLitres: number;
  product: Product | string | null | undefined;
  temperatureC?: number | null;
  dipDensity15?: number | null;
  ticketDensity15?: number | null;
}): Correction {
  const base: Correction = { observedLitres: input.observedLitres, litres15: input.observedLitres, corrected: false, vcf: null, temperatureC: input.temperatureC ?? null, density15: null, densitySource: null, note: null };
  if (input.temperatureC === null || input.temperatureC === undefined || !Number.isFinite(input.temperatureC)) return { ...base, note: "No temperature recorded: judged on litres as dipped." };
  if (input.product === "LPG") return { ...base, note: "LPG is outside ASTM Table 54B: judged on litres as dipped." };
  let density15: number | null = null;
  let densitySource: Correction["densitySource"] = null;
  if (input.dipDensity15) [density15, densitySource] = [input.dipDensity15, "DIP"];
  else if (input.ticketDensity15) [density15, densitySource] = [input.ticketDensity15, "TICKET"];
  else if (input.product && input.product in TYPICAL_DENSITY15) [density15, densitySource] = [TYPICAL_DENSITY15[input.product as keyof typeof TYPICAL_DENSITY15], "TYPICAL"];
  if (density15 === null) return { ...base, note: "No density for this product: judged on litres as dipped." };
  try {
    const vcf = vcf54B(input.temperatureC, density15);
    return { ...base, litres15: r2(input.observedLitres * vcf), corrected: true, vcf, density15, densitySource };
  } catch (err) {
    return { ...base, density15, densitySource, note: `${(err as Error).message} Judged on litres as dipped.` };
  }
}
