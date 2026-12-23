import { prisma } from "@/lib/db/client";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { addDays, businessDateOf, toDbDate, fromDbDate, type BusinessDate } from "@/lib/shared/time";
import { listExceptions } from "@/lib/exceptions/inbox";

/**
 * CMD-001 (v1): the Command Center's data, read from the KPI read models
 * (DM-008) plus small live counts (exceptions, approvals, trips). Yesterday is
 * the latest complete business day in the tenant's time zone; it is compared
 * with the average of the seven days before it.
 */
const num = (v: unknown) => Number(v ?? 0);

export type Kpi = { key: string; label: string; value: number; unit: "litres" | "naira" | "count"; baseline: number | null; tone: "good" | "warning" | "critical" | "neutral"; href: string };

export async function commandOverview(scope: { tenantId: string; userId: string; orgId: string | null; modules: string[] }, now = new Date()) {
  const policy = await getTenantPolicy(scope.tenantId, now);
  const yesterday = addDays(businessDateOf(now, policy.timezone), -1);
  const from = addDays(yesterday, -13);
  const days = await prisma.kpiTenantDay.findMany({
    where: { tenantId: scope.tenantId, businessDate: { gte: toDbDate(from), lte: toDbDate(yesterday) } },
    orderBy: { businessDate: "asc" },
  });
  const byDate = new Map(days.map((d) => [fromDbDate(d.businessDate), d]));
  const y = byDate.get(yesterday);
  const prior = Array.from({ length: 7 }, (_, i) => byDate.get(addDays(yesterday, -(i + 1)))).filter(Boolean) as typeof days;
  const avg = (f: (d: (typeof days)[number]) => number) => (prior.length ? prior.reduce((s, d) => s + f(d), 0) / prior.length : null);

  const stations = await prisma.station.count({ where: { tenantId: scope.tenantId, ...(scope.orgId ? { organizationId: scope.orgId } : {}) } });
  const shortOver = num(y?.shortOver);
  const tolerance = policy.tolerances.cashShort;
  const reporting = y?.stationsReporting ?? 0;
  const dayHref = "/admin/station/day-review";

  const kpis: Kpi[] = [
    { key: "litres", label: "Litres sold", value: num(y?.litresSold), unit: "litres", baseline: avg((d) => num(d.litresSold)), tone: "neutral", href: dayHref },
    { key: "sales", label: "Sales value", value: num(y?.salesAmount), unit: "naira", baseline: avg((d) => num(d.salesAmount)), tone: "neutral", href: "/admin/station/sales-reports" },
    {
      key: "shortOver", label: shortOver < 0 ? "Cash short" : "Cash over", value: Math.abs(shortOver), unit: "naira", baseline: null,
      tone: shortOver < -tolerance ? "critical" : Math.abs(shortOver) > tolerance ? "warning" : "good", href: dayHref,
    },
    {
      key: "reporting", label: "Stations reported", value: reporting, unit: "count", baseline: stations,
      tone: stations === 0 ? "neutral" : reporting >= stations ? "good" : reporting === 0 ? "critical" : "warning", href: dayHref,
    },
  ];

  const [exceptions, awaitingReview, inTransit] = await Promise.all([
    listExceptions({ tenantId: scope.tenantId, userId: scope.userId, orgId: scope.orgId }, {}, now),
    prisma.stationDay.count({ where: { tenantId: scope.tenantId, status: { in: ["SUBMITTED", "UNDER_REVIEW"] } } }),
    scope.modules.includes("FLEET") ? prisma.transport.count({ where: { tenantId: scope.tenantId, status: "IN_TRANSIT" } }) : Promise.resolve(null),
  ]);

  return {
    yesterday: yesterday as BusinessDate,
    hasData: !!y,
    kpis,
    exceptions: { counts: exceptions.counts, top: exceptions.items.slice(0, 5) },
    approvals: { stationDays: awaitingReview },
    trips: inTransit === null ? null : { inTransit },
  };
}
