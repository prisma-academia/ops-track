import { prisma } from "@/lib/db/client";
import type { StationDayStatus } from "@/lib/generated/prisma/client";
import type { DaySummary } from "@/lib/station/day";

/**
 * DM-008: KPI read models projected from station days. Idempotent: each call
 * replaces the rows for its station-day (and the tenant-day it rolls into),
 * so running it twice, out of order, or as a full rebuild gives the same rows.
 * Days that are not submitted (or were sent back / reopened) are not counted.
 * Worker-safe: no next/* imports.
 */
export const REPORTED_STATUSES: StationDayStatus[] = ["SUBMITTED", "UNDER_REVIEW", "APPROVED", "LOCKED"];

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v ?? 0) || 0);

/** Product rows from a stored day summary (pure). */
export function productRows(summary: DaySummary) {
  const byProduct = new Map<string, { litresSold: number; salesAmount: number; dipMinusMeter: number }>();
  const row = (p: string) => byProduct.get(p) ?? byProduct.set(p, { litresSold: 0, salesAmount: 0, dipMinusMeter: 0 }).get(p)!;
  for (const [p, v] of Object.entries(summary.sales?.byProduct ?? {})) {
    const r = row(p);
    r.litresSold += n(v.litres);
    r.salesAmount += n(v.amount);
  }
  for (const t of summary.tanks ?? []) row(t.product).dipMinusMeter += n(t.dipMinusMeter);
  return [...byProduct].map(([productType, v]) => ({ productType, ...v }));
}

export async function projectStationDay(dayId: string) {
  const day = await prisma.stationDay.findUnique({ where: { id: dayId }, select: { id: true, tenantId: true, stationId: true, businessDate: true, status: true, summary: true } });
  if (!day) return { rows: 0 };
  const rows = REPORTED_STATUSES.includes(day.status) && day.summary ? productRows(day.summary as unknown as DaySummary) : [];
  await prisma.$transaction(async (tx) => {
    await tx.kpiStationDay.deleteMany({ where: { tenantId: day.tenantId, stationId: day.stationId, businessDate: day.businessDate } });
    if (rows.length) {
      await tx.kpiStationDay.createMany({
        data: rows.map((r) => ({ tenantId: day.tenantId, stationId: day.stationId, businessDate: day.businessDate, dayStatus: day.status, ...r })),
      });
    }
  });
  await projectTenantDay(day.tenantId, day.businessDate);
  return { rows: rows.length };
}

export async function projectTenantDay(tenantId: string, businessDate: Date) {
  const days = await prisma.stationDay.findMany({
    where: { tenantId, businessDate, status: { in: REPORTED_STATUSES } },
    select: { status: true, summary: true },
  });
  const raised = await prisma.ticket.count({ where: { tenantId, stationDay: { businessDate } } });
  if (!days.length && !raised) {
    await prisma.kpiTenantDay.deleteMany({ where: { tenantId, businessDate } });
    return null;
  }
  const t = { litresSold: 0, salesAmount: 0, expectedCash: 0, tendered: 0, shortOver: 0 };
  for (const d of days) {
    const s = (d.summary ?? {}) as Partial<DaySummary>;
    t.litresSold += n(s.sales?.litres);
    t.salesAmount += n(s.sales?.amount);
    t.expectedCash += n(s.expectedCash);
    t.tendered += n(s.tenders?.total);
    t.shortOver += n(s.tenders?.shortOver);
  }
  const data = {
    ...t,
    stationsReporting: days.length,
    stationsApproved: days.filter((d) => d.status === "APPROVED" || d.status === "LOCKED").length,
    exceptionsRaised: raised,
    computedAt: new Date(),
  };
  return prisma.kpiTenantDay.upsert({
    where: { tenantId_businessDate: { tenantId, businessDate } },
    create: { tenantId, businessDate, ...data },
    update: data,
  });
}

/** Rebuild from source for a tenant (or all) and an optional date range. */
export async function rebuildKpis(opts: { tenantId?: string; from?: string; to?: string } = {}) {
  const businessDate = {
    ...(opts.from ? { gte: new Date(`${opts.from}T00:00:00Z`) } : {}),
    ...(opts.to ? { lte: new Date(`${opts.to}T00:00:00Z`) } : {}),
  };
  const where = { ...(opts.tenantId ? { tenantId: opts.tenantId } : {}), ...(opts.from || opts.to ? { businessDate } : {}) };
  // Clear first so rows for days that no longer exist go too.
  await prisma.kpiStationDay.deleteMany({ where });
  await prisma.kpiTenantDay.deleteMany({ where });
  const days = await prisma.stationDay.findMany({ where, select: { id: true }, orderBy: { businessDate: "asc" } });
  for (const d of days) await projectStationDay(d.id);
  return { days: days.length };
}

/** Outbox subscriber: re-project the day on every station-day transition. */
export async function projectStationDayEvent(event: { aggregateId: string }) {
  await projectStationDay(event.aggregateId);
}

