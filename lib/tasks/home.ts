import type { StationDayStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { addDays, businessDateOf, fromDbDate, toDbDate, type BusinessDate } from "@/lib/shared/time";

/**
 * UX-004 (`11` §3.3): the station part of a role home. For a station manager
 * (ST-1) it is their stations' day today (where it is in open → close →
 * review → locked); for an area or operations manager (EX-3) the same list
 * across every station they see, with yesterday's litres and stock variance
 * from the KPI read model, worst first. Read-only; each row opens the day.
 */
export type StationHomeRow = {
  stationId: string;
  name: string;
  today: StationDayStatus | null;
  yesterday: StationDayStatus | null;
  litresYesterday: number | null;
  variancePct: number | null;
  varianceOver: boolean;
};

const STEP: Record<StationDayStatus, number> = { OPEN: 0, REOPENED: 0, CLOSING: 1, RETURNED: 1, SUBMITTED: 2, UNDER_REVIEW: 2, APPROVED: 3, LOCKED: 4 };
export const DAY_STEPS = ["Open", "Close", "Review", "Approved", "Locked"] as const;
export const stepOf = (s: StationDayStatus | null) => (s === null ? -1 : STEP[s]);

export async function stationHome(input: { tenantId: string; userId: string; orgId: string | null; limit?: number }, now = new Date()): Promise<{ today: BusinessDate; rows: StationHomeRow[] }> {
  const policy = await getTenantPolicy(input.tenantId, now);
  const today = businessDateOf(now, policy.timezone);
  const yesterday = addDays(today, -1);
  const me = await prisma.tenantUser.findUnique({ where: { id: input.userId }, select: { stations: { select: { id: true, name: true }, orderBy: { name: "asc" } } } });
  const stations = me?.stations.length
    ? me.stations
    : await prisma.station.findMany({ where: { tenantId: input.tenantId, ...(input.orgId ? { organizationId: input.orgId } : {}) }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 200 });
  if (!stations.length) return { today, rows: [] };
  const ids = stations.map((s) => s.id);
  const [days, kpis] = await Promise.all([
    prisma.stationDay.findMany({ where: { tenantId: input.tenantId, stationId: { in: ids }, businessDate: { in: [toDbDate(today), toDbDate(yesterday)] } }, select: { stationId: true, businessDate: true, status: true } }),
    prisma.kpiStationDay.findMany({ where: { tenantId: input.tenantId, stationId: { in: ids }, businessDate: toDbDate(yesterday) }, select: { stationId: true, productType: true, litresSold: true, dipMinusMeter: true } }),
  ]);
  const status = new Map(days.map((d) => [`${d.stationId}:${fromDbDate(d.businessDate)}`, d.status]));
  const limits = policy.tolerances.stockVariancePct as Record<string, number>;
  const rows = stations.map((s): StationHomeRow => {
    const mine = kpis.filter((k) => k.stationId === s.id);
    const litres = mine.reduce((n, k) => n + Number(k.litresSold), 0);
    const gap = mine.reduce((n, k) => n + Math.abs(Number(k.dipMinusMeter)), 0);
    const over = mine.some((k) => Number(k.litresSold) > 0 && limits[k.productType] !== undefined && (Math.abs(Number(k.dipMinusMeter)) / Number(k.litresSold)) * 100 > limits[k.productType]!);
    return {
      stationId: s.id,
      name: s.name,
      today: status.get(`${s.id}:${today}`) ?? null,
      yesterday: status.get(`${s.id}:${yesterday}`) ?? null,
      litresYesterday: mine.length ? litres : null,
      variancePct: litres > 0 ? (gap / litres) * 100 : null,
      varianceOver: over,
    };
  });
  // Needs attention first: yesterday not yet submitted, then a variance beyond tolerance.
  rows.sort((a, b) => Number(stepOf(a.yesterday) >= 2) - Number(stepOf(b.yesterday) >= 2) || Number(b.varianceOver) - Number(a.varianceOver) || a.name.localeCompare(b.name));
  return { today, rows: rows.slice(0, input.limit ?? 50) };
}
