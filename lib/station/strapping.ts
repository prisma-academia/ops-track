import { DomainError } from "@/lib/api/domain-error";

/**
 * STN-002 (US-3.10): tank calibration (strapping) charts and the volume
 * maths behind a dip in centimetres.
 *
 *   gross litres  = chart(dip cm)                (linear between chart rows)
 *   water litres  = chart(water cm)              (water sits at the bottom)
 *   net litres    = gross − water                (what the book holds)
 *   litres @15 °C = net × VCF(product, °C)       (recorded for reconciliation)
 *
 * The VCF uses the API/ASTM Table 54B form, VCF = exp(−α·Δt·(1 + 0.8·α·Δt)),
 * with α15 = K0/ρ² + K1/ρ for a typical density per product. LPG is stored
 * under pressure and is not corrected here.
 */
export type StrappingPoint = [cm: number, litres: number];

const MAX_ROWS = 5000;

/** CSV with two columns, cm and litres; a header row and blank lines are fine. */
export function parseStrappingCsv(text: string): StrappingPoint[] {
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const points: StrappingPoint[] = [];
  rows.forEach((row, i) => {
    const cells = row.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ""));
    const [cm, litres] = [Number(cells[0]), Number((cells[1] ?? "").replace(/,/g, ""))];
    if (!Number.isFinite(cm) || !Number.isFinite(litres)) {
      if (i === 0) return; // header
      throw new DomainError(400, "validation_error", `Row ${i + 1}: expected "cm,litres", got "${row.slice(0, 40)}".`);
    }
    points.push([cm, litres]);
  });
  return validatePoints(points);
}

export function validatePoints(points: StrappingPoint[]): StrappingPoint[] {
  if (points.length < 2) throw new DomainError(400, "validation_error", "A strapping chart needs at least two rows.");
  if (points.length > MAX_ROWS) throw new DomainError(400, "validation_error", `A strapping chart can have at most ${MAX_ROWS} rows.`);
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < sorted.length; i++) {
    const [cm, l] = sorted[i];
    if (cm < 0 || l < 0) throw new DomainError(400, "validation_error", "Centimetres and litres can't be negative.");
    if (i > 0 && (cm <= sorted[i - 1][0] || l <= sorted[i - 1][1])) {
      throw new DomainError(400, "validation_error", `Row at ${cm} cm: both centimetres and litres must increase down the chart.`);
    }
  }
  return sorted;
}

/** Litres at a dip, interpolating linearly between the chart rows on either side. */
export function litresAt(points: StrappingPoint[], cm: number): number {
  if (!Number.isFinite(cm) || cm < 0) throw new DomainError(400, "validation_error", "A dip can't be negative.");
  const [first, last] = [points[0], points[points.length - 1]];
  if (cm > last[0]) throw new DomainError(400, "dip_out_of_range", `${cm} cm is above the chart's ${last[0]} cm. Check the dip or the chart.`);
  if (cm <= first[0]) return first[0] === 0 ? first[1] : (first[1] * cm) / first[0];
  let lo = 0, hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] <= cm) lo = mid;
    else hi = mid;
  }
  const [c0, l0] = points[lo], [c1, l1] = points[hi];
  return l0 + ((cm - c0) * (l1 - l0)) / (c1 - c0);
}

/** Typical density at 15 °C (kg/m³) and the Table 54B constants per product. */
const PRODUCT_EXPANSION: Record<string, { rho: number; k0: number; k1: number } | null> = {
  PMS: { rho: 740, k0: 346.4228, k1: 0.4388 },
  AGO: { rho: 840, k0: 186.9696, k1: 0.4862 },
  DPK: { rho: 800, k0: 594.5418, k1: 0 },
  LPG: null,
};

/** Volume correction factor to 15 °C; 1 when the product isn't corrected or no temperature was taken. */
export function vcf15(product: string, temperatureC: number | null | undefined): number {
  const p = PRODUCT_EXPANSION[product];
  if (!p || temperatureC == null) return 1;
  if (temperatureC < -10 || temperatureC > 60) throw new DomainError(400, "validation_error", "Temperature must be between −10 and 60 °C.");
  const alpha = p.k0 / (p.rho * p.rho) + p.k1 / p.rho;
  const dt = temperatureC - 15;
  return Math.exp(-alpha * dt * (1 + 0.8 * alpha * dt));
}

const round = (n: number, dp: number) => Math.round(n * 10 ** dp) / 10 ** dp;

/** Everything a cm dip gives: gross, water, net (the book figure) and litres at 15 °C. */
export function dipVolumes(input: { points: StrappingPoint[]; product: string; dipCm: number; waterCm?: number | null; temperatureC?: number | null }) {
  const gross = litresAt(input.points, input.dipCm);
  const waterCm = input.waterCm ?? 0;
  if (waterCm > input.dipCm) throw new DomainError(400, "validation_error", "The water dip can't be above the product dip.");
  const water = waterCm > 0 ? litresAt(input.points, waterCm) : 0;
  const net = Math.max(0, gross - water);
  const factor = vcf15(input.product, input.temperatureC);
  return { grossLiters: round(gross, 2), waterLiters: round(water, 2), netLiters: round(net, 2), liters15: round(net * factor, 2), vcf: round(factor, 5) };
}
