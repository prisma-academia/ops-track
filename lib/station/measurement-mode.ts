import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { getTenantPolicy, modeFor, saveTenantPolicy, type TenantPolicyDoc } from "@/lib/tenant/policy";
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
 *
 * A station may run in its own mode (policy.stationModes): its step is judged
 * on its own evidence. A business-wide step is judged on the stations that
 * follow the business setting.
 */
export type Mode = TenantPolicyDoc["measurementMode"];
export const MODE_ORDER: Mode[] = ["DIP", "HYBRID", "METER"];
export const WINDOW_DAYS = 28;
export const MIN_DAYS = 14;
export const MAX_OVER_SHARE = 0.1;

export type ProductRun = { product: string; daysCompared: number; dipLitres: number; meterLitres: number; gapPct: number | null; daysOver: number; limitPct: number; ready: boolean; why: string | null };
export type StationRun = {
  stationId: string;
  name: string;
  products: ProductRun[];
  ready: boolean;
  /** The mode the station runs in, and its own setting (null = follows the business). */
  mode: Mode;
  ownMode: Mode | null;
  next: Mode | null;
};

export const nextMode = (m: Mode): Mode | null => MODE_ORDER[MODE_ORDER.indexOf(m) + 1] ?? null;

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
    const mode = modeFor(policy, s.id);
    return { stationId: s.id, name: s.name, products, ready: products.length > 0 && products.every((p) => p.ready), mode, ownMode: policy.stationModes[s.id] ?? null, next: nextMode(mode) };
  });
  const active = report.filter((s) => s.products.length > 0 && s.ownMode === null);
  return { mode: policy.measurementMode, windowDays: days, stations: report, ready: active.length > 0 && active.every((s) => s.ready) };
}

/**
 * Check a change of measurement mode. Back is always fine; forward is one
 * step and needs the dual run to be ready, or an owner's written override.
 */
export async function assertModeChange(input: { tenantId: string; from: Mode; to: Mode; isOwner: boolean; overrideReason?: string | null; stationId?: string | null }) {
  const [a, b] = [MODE_ORDER.indexOf(input.from), MODE_ORDER.indexOf(input.to)];
  if (b <= a) return { overridden: false };
  if (b - a > 1) throw new DomainError(409, "mode_step_too_far", `Move from ${input.from} to ${MODE_ORDER[a + 1]} first, then to ${input.to}.`);
  const report = await dualRunReport(input.tenantId);
  const station = input.stationId ? report.stations.find((s) => s.stationId === input.stationId) : null;
  if (input.stationId && !station) throw new DomainError(404, "not_found", "Station not found.");
  if (station ? station.ready : report.ready) return { overridden: false };
  const reason = input.overrideReason?.trim();
  if (!reason) {
    const judged = station ? [station] : report.stations.filter((s) => s.ownMode === null);
    const first = judged.flatMap((s) => s.products.filter((p) => !p.ready).map((p) => `${s.name} ${p.product}: ${p.why}`))[0];
    throw new DomainError(409, "mode_not_ready", `Dips and meters don't agree well enough yet${first ? ` (${first})` : " (no approved days with meter readings)"}. An owner can override with a reason.`);
  }
  if (!input.isOwner) throw new DomainError(403, "forbidden", "Only the business owner can override the dual-run check.");
  if (reason.length < 10) throw new DomainError(400, "remark_required", "Explain the override in a sentence.");
  return { overridden: true };
}

/**
 * STN-010: change how stock is measured, for the business or one station
 * (`mode: "DEFAULT"` puts a station back on the business setting). Checked by
 * assertModeChange, saved as a new policy version with the reason in its note.
 */
export async function changeMeasurementMode(input: { tenantId: string; userId: string; isOwner: boolean; mode: Mode | "DEFAULT"; stationId?: string | null; overrideReason?: string | null }) {
  const current = await getTenantPolicy(input.tenantId);
  const { version: _version, ...policy } = current;
  void _version;
  if (!input.stationId) {
    if (input.mode === "DEFAULT") throw new DomainError(400, "validation_error", "Pick a mode for the business.");
    if (current.measurementMode === input.mode) return { changed: false as const, mode: input.mode, version: current.version, overridden: false, from: current.measurementMode };
    const gate = await assertModeChange({ tenantId: input.tenantId, from: current.measurementMode, to: input.mode, isOwner: input.isOwner, overrideReason: input.overrideReason });
    const note = (gate.overridden ? `Measurement mode ${current.measurementMode} → ${input.mode}, override: ${input.overrideReason}` : `Measurement mode ${current.measurementMode} → ${input.mode} (dual run within tolerance)`).slice(0, 200);
    const row = await saveTenantPolicy({ tenantId: input.tenantId, policy: { ...policy, measurementMode: input.mode }, createdById: input.userId, note });
    return { changed: true as const, mode: input.mode, version: row.version, overridden: gate.overridden, from: current.measurementMode, policyId: row.id };
  }
  const station = await prisma.station.findFirst({ where: { id: input.stationId, tenantId: input.tenantId }, select: { id: true, name: true } });
  if (!station) throw new DomainError(404, "not_found", "Station not found.");
  const from = modeFor(current, station.id);
  const to = input.mode === "DEFAULT" ? current.measurementMode : input.mode;
  const own = current.stationModes[station.id] ?? null;
  const wantOwn = input.mode === "DEFAULT" ? null : input.mode;
  if (own === wantOwn) return { changed: false as const, mode: to, version: current.version, overridden: false, from };
  const gate = from === to ? { overridden: false } : await assertModeChange({ tenantId: input.tenantId, from, to, isOwner: input.isOwner, overrideReason: input.overrideReason, stationId: station.id });
  const stationModes = { ...current.stationModes };
  if (wantOwn) stationModes[station.id] = wantOwn;
  else delete stationModes[station.id];
  const what = wantOwn ? `${from} → ${to}` : `back to the business setting (${to})`;
  const note = (`${station.name}: measurement mode ${what}` + (gate.overridden ? `, override: ${input.overrideReason}` : from === to ? "" : " (dual run within tolerance)")).slice(0, 200);
  const row = await saveTenantPolicy({ tenantId: input.tenantId, policy: { ...policy, stationModes }, createdById: input.userId, note });
  return { changed: true as const, mode: to, version: row.version, overridden: gate.overridden, from, policyId: row.id };
}
