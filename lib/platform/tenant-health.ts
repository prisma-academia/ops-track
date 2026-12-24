import type { TenantStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { failedActivityWhere } from "@/lib/activity/status";
import { computeEntitlements, type Entitlements } from "@/lib/billing/entitlements";
import { tenantHealth, type Health } from "./tenant-360";

/**
 * PLAT-001 (US-1.3): tenant health and usage across every workspace, so staff
 * spot churn early. One row per workspace (archived and pending deletion are
 * left out): the CON-003 health score, last activity, days submitted on time,
 * errors, AI spend and usage counts. Each figure is one grouped query over
 * all tenants, never a query per tenant. Platform context.
 *
 * "On time" for a station day: submitted by noon (Lagos) the next day. The
 * window is the last 30 days whose deadline has passed; a station counts from
 * the day it was created. Storage is not measured yet (no per-file sizes).
 * Plan-limit usage (follow-up) is worked out from the subscriptions loaded in
 * the same grouped read (plan version + add-ons + overrides, BIL-005).
 */

const DAY = 86_400_000;
export const ON_TIME_WINDOW_DAYS = 30;
/** Noon the next day in Lagos (UTC+1), counted from the business date at 00:00 UTC. */
export const ON_TIME_DEADLINE_HOURS = 35;

export type TenantHealthRow = {
  id: string;
  slug: string;
  name: string;
  status: TenantStatus;
  plan: string | null;
  subscriptionStatus: string | null;
  createdAt: string;
  health: Health;
  lastActivityAt: string | null;
  /** Station days submitted on time / expected in the window; null when the workspace has no stations. */
  onTime: { submitted: number; onTime: number; expected: number; rate: number | null } | null;
  errors7d: { failedActions: number; deadEvents: number; failedDeliveries: number; total: number };
  ai30d: { calls: number; costMicros: string };
  usage: { users: number; stations: number; trucks: number; clients: number };
  overdueInvoices: number;
  /** PLAT-001 (follow-up): highest usage / plan limit (null = nothing limited or no subscription) and the limits reached. */
  planUsage: { peakRatio: number | null; atLimit: string[] };
};

const LIMITED = ["stations", "trucks", "users", "clients"] as const;

/** Pure: usage against the plan's limits for one workspace. */
export function planUsageFor(e: Entitlements | null, usage: Record<(typeof LIMITED)[number], number>): TenantHealthRow["planUsage"] {
  if (!e) return { peakRatio: null, atLimit: [] };
  const limited = LIMITED.filter((k) => e[k] !== null && (e[k] as number) > 0);
  const ratios = limited.map((k) => usage[k] / (e[k] as number));
  return { peakRatio: ratios.length ? Math.max(...ratios) : null, atLimit: limited.filter((k) => usage[k] >= (e[k] as number)) };
}

/** Pure: on-time counts for one workspace's stations and submitted days. */
export function onTimeStats(
  stations: { createdAt: Date }[],
  days: { businessDate: Date; submittedAt: Date | null }[],
  now: Date,
): TenantHealthRow["onTime"] {
  if (!stations.length) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  // The newest day whose deadline has passed: yesterday's deadline is today at noon.
  const last = now.getTime() >= today + (ON_TIME_DEADLINE_HOURS - 24) * 3_600_000 ? today - DAY : today - 2 * DAY;
  const first = last - (ON_TIME_WINDOW_DAYS - 1) * DAY;
  let expected = 0;
  for (const s of stations) {
    const from = Math.max(first, Date.UTC(s.createdAt.getUTCFullYear(), s.createdAt.getUTCMonth(), s.createdAt.getUTCDate()));
    if (from <= last) expected += Math.floor((last - from) / DAY) + 1;
  }
  let submitted = 0;
  let onTime = 0;
  for (const d of days) {
    const t = d.businessDate.getTime();
    if (t < first || t > last || !d.submittedAt) continue;
    submitted++;
    if (d.submittedAt.getTime() <= t + ON_TIME_DEADLINE_HOURS * 3_600_000) onTime++;
  }
  return { submitted, onTime, expected, rate: expected ? Math.min(1, onTime / expected) : null };
}

const countBy = (rows: { tenantId: string | null; _count: { _all: number } }[]) => new Map(rows.filter((r) => r.tenantId).map((r) => [r.tenantId as string, r._count._all]));

export async function loadTenantHealthTable(now = new Date()): Promise<TenantHealthRow[]> {
  const weekAgo = new Date(now.getTime() - 7 * DAY);
  const monthAgo = new Date(now.getTime() - 30 * DAY);
  const windowStart = new Date(now.getTime() - (ON_TIME_WINDOW_DAYS + 3) * DAY);

  const tenants = await prisma.tenant.findMany({
    where: { status: { in: ["ACTIVE", "SUSPENDED"] } },
    select: { id: true, slug: true, name: true, status: true, readOnlyAt: true, createdAt: true },
    orderBy: { name: "asc" },
  });
  const ids = tenants.map((t) => t.id);
  if (!ids.length) return [];
  const inTenants = { tenantId: { in: ids } };

  const [subs, logins, activity, failed, dead, failedDeliveries, findings, ai, users, stations, trucks, clients, days, invoices] = await Promise.all([
    prisma.billingSubscription.findMany({
      where: inTenants,
      select: { tenantId: true, status: true, overrides: true, planVersion: { select: { entitlements: true, plan: { select: { name: true } } } }, items: { select: { quantity: true, addon: { select: { entitlementKey: true } } } } },
    }),
    prisma.tenantUser.groupBy({ by: ["tenantId"], where: inTenants, _max: { lastLoginAt: true } }),
    prisma.activityLog.groupBy({ by: ["tenantId"], where: { ...inTenants, createdAt: { gte: monthAgo } }, _max: { createdAt: true } }),
    prisma.activityLog.groupBy({ by: ["tenantId"], where: { ...inTenants, createdAt: { gte: weekAgo }, ...failedActivityWhere() }, _count: { _all: true } }),
    prisma.outboxEvent.groupBy({ by: ["tenantId"], where: { ...inTenants, status: "DEAD", occurredAt: { gte: weekAgo } }, _count: { _all: true } }),
    prisma.notificationDelivery.groupBy({ by: ["tenantId"], where: { ...inTenants, status: "FAILED", createdAt: { gte: weekAgo } }, _count: { _all: true } }),
    prisma.integrityFinding.groupBy({ by: ["tenantId"], where: { ...inTenants, resolvedAt: null, severity: "critical" }, _count: { _all: true } }),
    prisma.aiInteraction.groupBy({ by: ["tenantId"], where: { ...inTenants, createdAt: { gte: monthAgo } }, _count: { _all: true }, _sum: { costMicros: true } }),
    prisma.tenantUser.groupBy({ by: ["tenantId"], where: { ...inTenants, status: "ACTIVE" }, _count: { _all: true } }),
    prisma.station.findMany({ where: inTenants, select: { tenantId: true, createdAt: true } }),
    prisma.truck.groupBy({ by: ["tenantId"], where: { ...inTenants, isActive: true }, _count: { _all: true } }),
    // Active clients, as counted against the plan limit (lib/billing/limits.ts usageFor).
    prisma.client.groupBy({ by: ["tenantId"], where: { ...inTenants, status: "ACTIVE" }, _count: { _all: true } }),
    prisma.stationDay.findMany({ where: { ...inTenants, businessDate: { gte: windowStart } }, select: { tenantId: true, businessDate: true, submittedAt: true } }),
    prisma.billingInvoice.groupBy({ by: ["tenantId"], where: { ...inTenants, status: { in: ["OPEN", "PARTIALLY_PAID"] }, dueAt: { lt: now } }, _count: { _all: true } }),
  ]);

  const sub = new Map(subs.map((s) => [s.tenantId, s]));
  const lastLogin = new Map(logins.map((l) => [l.tenantId, l._max.lastLoginAt ?? null]));
  const lastAction = new Map(activity.filter((a) => a.tenantId).map((a) => [a.tenantId as string, a._max.createdAt ?? null]));
  const failedBy = countBy(failed);
  const deadBy = countBy(dead);
  const failedDeliveriesBy = countBy(failedDeliveries);
  const findingsBy = countBy(findings);
  const aiBy = new Map(ai.map((a) => [a.tenantId, { calls: a._count._all, cost: a._sum.costMicros ?? BigInt(0) }]));
  const usersBy = countBy(users);
  const trucksBy = countBy(trucks);
  const clientsBy = countBy(clients);
  const overdueBy = countBy(invoices);
  const stationsBy = new Map<string, { createdAt: Date }[]>();
  for (const s of stations) stationsBy.set(s.tenantId, [...(stationsBy.get(s.tenantId) ?? []), s]);
  const daysBy = new Map<string, { businessDate: Date; submittedAt: Date | null }[]>();
  for (const d of days) daysBy.set(d.tenantId, [...(daysBy.get(d.tenantId) ?? []), d]);

  return tenants.map((t) => {
    const s = sub.get(t.id);
    const login = lastLogin.get(t.id) ?? null;
    const action = lastAction.get(t.id) ?? null;
    const lastActivity = [login, action].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const failedActions = failedBy.get(t.id) ?? 0;
    const deadEvents = deadBy.get(t.id) ?? 0;
    const failedDel = failedDeliveriesBy.get(t.id) ?? 0;
    const overdue = overdueBy.get(t.id) ?? 0;
    const tenantStations = stationsBy.get(t.id) ?? [];
    const aiUse = aiBy.get(t.id);
    const usage = { users: usersBy.get(t.id) ?? 0, stations: tenantStations.length, trucks: trucksBy.get(t.id) ?? 0, clients: clientsBy.get(t.id) ?? 0 };
    const planUsage = planUsageFor(
      s ? computeEntitlements({ plan: s.planVersion.entitlements, addons: s.items.map((i) => ({ entitlementKey: i.addon.entitlementKey, quantity: i.quantity })), overrides: s.overrides }) : null,
      usage,
    );
    return {
      id: t.id,
      slug: t.slug,
      name: t.name,
      status: t.status,
      plan: s?.planVersion.plan.name ?? null,
      subscriptionStatus: s?.status ?? null,
      createdAt: t.createdAt.toISOString(),
      health: tenantHealth(
        {
          status: t.status,
          readOnly: !!t.readOnlyAt,
          subscriptionStatus: s?.status ?? null,
          lastLoginAt: login,
          failedActions7d: failedActions,
          overdueInvoices: overdue,
          openCriticalFindings: findingsBy.get(t.id) ?? 0,
          peakUsageRatio: planUsage.peakRatio,
        },
        now,
      ),
      lastActivityAt: lastActivity?.toISOString() ?? null,
      onTime: onTimeStats(tenantStations, daysBy.get(t.id) ?? [], now),
      errors7d: { failedActions, deadEvents, failedDeliveries: failedDel, total: failedActions + deadEvents + failedDel },
      ai30d: { calls: aiUse?.calls ?? 0, costMicros: (aiUse?.cost ?? BigInt(0)).toString() },
      usage,
      overdueInvoices: overdue,
      planUsage,
    };
  });
}

/** AI cost in US dollars from micro-dollars (costMicros), two decimals. */
export function aiDollars(costMicros: string): string {
  const micros = BigInt(costMicros);
  const cents = (micros + BigInt(5_000)) / BigInt(10_000);
  return `$${(cents / BigInt(100)).toString()}.${(cents % BigInt(100)).toString().padStart(2, "0")}`;
}

export const TENANT_HEALTH_CSV_HEADER = [
  "Workspace",
  "Address",
  "Status",
  "Plan",
  "Subscription",
  "Health score",
  "Grade",
  "Signals",
  "Last activity",
  "Days on time",
  "Days expected",
  "On-time rate",
  "Errors (7 days)",
  "AI calls (30 days)",
  "AI cost USD (30 days)",
  "Users",
  "Stations",
  "Trucks",
  "Clients",
  "Overdue invoices",
  "Peak plan usage",
  "At plan limit",
] as const;

export function tenantHealthCsvRow(r: TenantHealthRow): unknown[] {
  return [
    r.name,
    r.slug,
    r.status,
    r.plan ?? "",
    r.subscriptionStatus ?? "",
    r.health.score,
    r.health.grade,
    r.health.signals.join("; "),
    r.lastActivityAt ?? "",
    r.onTime?.onTime ?? "",
    r.onTime?.expected ?? "",
    r.onTime?.rate != null ? `${Math.round(r.onTime.rate * 100)}%` : "",
    r.errors7d.total,
    r.ai30d.calls,
    aiDollars(r.ai30d.costMicros).slice(1),
    r.usage.users,
    r.usage.stations,
    r.usage.trucks,
    r.usage.clients,
    r.overdueInvoices,
    r.planUsage.peakRatio !== null ? `${Math.round(r.planUsage.peakRatio * 100)}%` : "",
    r.planUsage.atLimit.join("; "),
  ];
}
