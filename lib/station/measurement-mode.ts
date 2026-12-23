import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { getTenantPolicy, type TenantPolicyDoc } from "@/lib/tenant/policy";
import type { DaySummary } from "@/lib/station/day";

/**
 * STN-010 (W1): moving a tenant from dips to meters, safely.
 *
 *   DIP ─► HYBRID ─► METER      (one step at a time; stepping back is always allowed)
 *
 * The evidence is the dual run: on every approved station day the summary
 * already holds, per tank, litres sold by dip and by meter. A step forward
 * needs, for every station and product that sold fuel in the window:
 *   - at least MIN_DAYS days with meter readings, and
 *   - no more than MAX_OVER_SHARE of those days beyond the product's
 *     stock-variance tolerance, and
 *   - the window's total dip-vs-meter gap within that tolerance.
 * An owner may override with a written reason (recorded on the policy version).
 */
export type Mode = TenantPolicyDoc["measurementMode"];
export const MODE_ORDER: Mode[] = ["DIP", "HYBRID", "METER"];
export const WINDOW_DAYS = 28;
export const MIN_DAYS = 14;
export const MAX_OVER_SHARE = 0.1;

export type ProductRun = { product: string; daysCompared: number; dipLitres: number; meterLitres: number; gapPct: number | null; daysOver: number; limitPct: number; ready: boolean; why: string | null };
export type StationRun = { stationId: string; name: string; products: ProductRun[]; ready: boolean };

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The dual-run comparison per station and product over the last `days` days. */
export async function dualRunReport(tenantId: string, opts: { days?: number; now?: Date } = {}) {
  const days = opts.days ?? WINDOW_DAYS;
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - days * 86_400_000);
  const policy = await getTenantPolicy(tenantId);
  const [stations, rows] = await Promise.all([
    prisma.station.findMany({ where: { tenantId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.stationDay.findMany({ where: { tenantId, status: { in: ["APPROVED", "LOCKED"] }, businessDate: { gte: since }, summary: { not: undefined } }, select: { stationId: true, summary: true } }),
  ]);
  const limits = policy.tolerances.stockVariancePct as Record<string, number>;
  const acc = new Map<string, Map<string, { days: number; dip: number; meter: number; over: number }>>();
  for (const row of rows) {
    const summary = row.summary as unknown as DaySummary | null;
    if (!summary?.tanks) continue;
    const perProduct = new Map<string, { dip: number; meter: number }>();
    for (const t of summary.tanks) {
      if (!(t.meterLitres > 0) && !(t.litresSold > 0)) continue;
      const p = perProduct.get(t.product) ?? { dip: 0, meter: 0 };
      p.dip += t.litresSold || 0;
      p.meter += t.meterLitres || 0;
      perProduct.set(t.product, p);
    }
    const st = acc.get(row.stationId) ?? new Map();
    for (const [product, v] of perProduct) {
      const a = st.get(product) ?? { days: 0, dip: 0, meter: 0, over: 0 };
      a.dip += v.dip;
      if (v.meter > 0) {
        a.days += 1;
        a.meter += v.meter;
        if ((Math.abs(v.dip - v.meter) / v.meter) * 100 > (limits[product] ?? 0.5)) a.over += 1;
      }
      st.set(product, a);
    }
    acc.set(row.stationId, st);
  }
  const report: StationRun[] = stations.map((s) => {
    const products: ProductRun[] = [...(acc.get(s.id) ?? new Map()).entries()].map(([product, a]) => {
      const limitPct = limits[product] ?? 0.5;
      const gapPct = a.meter > 0 ? r2((Math.abs(a.dip - a.meter) / a.meter) * 100) : null;
      const why =
        a.days < MIN_DAYS ? `${a.days} of ${MIN_DAYS} days with meter readings` :
        a.over / a.days > MAX_OVER_SHARE ? `${a.over} of ${a.days} days beyond the ${limitPct}% tolerance` :
        gapPct !== null && gapPct > limitPct ? `dip and meter differ by ${gapPct}% over the period (tolerance ${limitPct}%)` : null;
      return { product, daysCompared: a.days, dipLitres: r2(a.dip), meterLitres: r2(a.meter), gapPct, daysOver: a.over, limitPct, ready: why === null, why };
    });
    return { stationId: s.id, name: s.name, products, ready: products.length > 0 && products.every((p) => p.ready) };
  });
  const active = report.filter((s) => s.products.length > 0);
  return { mode: policy.measurementMode, windowDays: days, stations: report, ready: active.length > 0 && active.every((s) => s.ready) };
}

/**
 * Check a change of measurement mode. Back is always fine; forward is one
 * step and needs the dual run to be ready, or an owner's written override.
 */
export async function assertModeChange(input: { tenantId: string; from: Mode; to: Mode; isOwner: boolean; overrideReason?: string | null }) {
  const [a, b] = [MODE_ORDER.indexOf(input.from), MODE_ORDER.indexOf(input.to)];
  if (b <= a) return { overridden: false };
  if (b - a > 1) throw new DomainError(409, "mode_step_too_far", `Move from ${input.from} to ${MODE_ORDER[a + 1]} first, then to ${input.to}.`);
  const report = await dualRunReport(input.tenantId);
  if (report.ready) return { overridden: false };
  const reason = input.overrideReason?.trim();
  if (!reason) {
    const first = report.stations.flatMap((s) => s.products.filter((p) => !p.ready).map((p) => `${s.name} ${p.product}: ${p.why}`))[0];
    throw new DomainError(409, "mode_not_ready", `Dips and meters don't agree well enough yet${first ? ` (${first})` : " (no approved days with meter readings)"}. An owner can override with a reason.`);
  }
  if (!input.isOwner) throw new DomainError(403, "forbidden", "Only the business owner can override the dual-run check.");
  if (reason.length < 10) throw new DomainError(400, "remark_required", "Explain the override in a sentence.");
  return { overridden: true };
}
