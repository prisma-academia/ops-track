import { prisma } from "@/lib/db/client";
import { runWithContext } from "@/lib/db/tenant-context";
import { logger } from "@/lib/logger";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { notifyInApp } from "@/lib/notifications/in-app";
import { depotExposure, type Exposure } from "@/lib/fleet/depot-exposure";
import { laneAnalytics, type LaneAnalytics } from "@/lib/fleet/lane-analytics";
import { businessToday } from "@/lib/fleet/compliance";

/**
 * FLT-008 / FLT-009 follow-up: the daily fleet alerts, as in-app notices.
 *
 *   unlifted product   orders whose product has waited at the depot over
 *                      60 days (the oldest ageing bucket) and not been
 *                      alerted in the last 7 days: to owners and fleet
 *                      report readers. Weekly at most, so it nags without
 *                      flooding.
 *   outlier trips      trips finished yesterday whose transit ran over 1.5x
 *                      the lane's normal time or that lost over 0.5 %
 *                      (FLT-009 rules): to owners and dispatchers.
 *   demurrage running  trucks waiting at the destination beyond the lane's
 *                      free hours now: to owners and dispatchers.
 *
 * Each notice is sent once per tenant per day (a notice with the same title
 * already sent today is not repeated), so a rerun does not double up.
 */

export const UNLIFTED_ALERT_DAYS = 60;
const DAY = 86_400_000;

const L = (n: number) => `${Math.round(n).toLocaleString("en-NG")} L`;
const N = (n: number) => `NGN ${Math.round(n).toLocaleString("en-NG")}`;

export type FleetAlert = { title: string; body: string; audience: "reports" | "dispatch" };

/** Pure: the notices for one tenant. */
export function buildFleetAlerts(input: { exposure: Pick<Exposure, "orders"> | null; lanes: Pick<LaneAnalytics, "outlierTrips" | "waiting"> | null; yesterday: { from: Date; to: Date }; unlifted: { weeklyDue: boolean } }): FleetAlert[] {
  const out: FleetAlert[] = [];
  if (input.exposure && input.unlifted.weeklyDue) {
    const old = input.exposure.orders.filter((o) => o.unlifted > 0 && o.ageDays > UNLIFTED_ALERT_DAYS);
    if (old.length) {
      const litres = old.reduce((s, o) => s + o.unlifted, 0);
      const value = old.reduce((s, o) => s + o.unliftedValue, 0);
      const lines = old.slice(0, 10).map((o) => `• ${o.reference ?? "Order"} at ${o.depot}: ${L(o.unlifted)} ${o.productType} not lifted after ${o.ageDays} days (${N(o.unliftedValue)})`);
      out.push({
        title: `Product waiting at the depot over ${UNLIFTED_ALERT_DAYS} days`,
        body: `${old.length} order${old.length === 1 ? "" : "s"}, ${L(litres)} worth ${N(value)}.\n${lines.join("\n")}${old.length > 10 ? `\n…and ${old.length - 10} more.` : ""}\n\nLift it or agree a refund with the supplier. See Fleet > Reports > Depot stock & exposure.`,
        audience: "reports",
      });
    }
  }
  if (input.lanes) {
    const y = input.lanes.outlierTrips.filter((t) => t.completedAt && new Date(t.completedAt) >= input.yesterday.from && new Date(t.completedAt) < input.yesterday.to);
    if (y.length) {
      out.push({
        title: "Trips out of the ordinary yesterday",
        body: `${y.length} trip${y.length === 1 ? "" : "s"} finished yesterday stood out.\n${y.slice(0, 10).map((t) => `• ${t.truck ?? "Truck"} on ${t.lane}${t.driver ? ` (${t.driver})` : ""}: ${t.reasons.join(", ")}`).join("\n")}${y.length > 10 ? `\n…and ${y.length - 10} more.` : ""}\n\nSee Fleet > Reports > Lane analytics.`,
        audience: "dispatch",
      });
    }
    const late = input.lanes.waiting.filter((w) => w.demurrageH > 0);
    if (late.length) {
      const cost = late.reduce((s, w) => s + w.demurrageCost, 0);
      out.push({
        title: "Trucks waiting past the free time",
        body: `${late.length} truck${late.length === 1 ? "" : "s"} waiting to discharge.\n${late.slice(0, 10).map((w) => `• ${w.truck ?? "Truck"} on ${w.lane}: waiting ${Math.round(w.waitedH)} h, ${Math.round(w.demurrageH)} h past the ${w.freeH} h free${w.demurrageCost > 0 ? ` (${N(w.demurrageCost)} so far)` : ""}`).join("\n")}${late.length > 10 ? `\n…and ${late.length - 10} more.` : ""}${cost > 0 ? `\n\nDemurrage so far: ${N(cost)}.` : ""}\nDischarge them and complete the trips.`,
        audience: "dispatch",
      });
    }
  }
  return out;
}

async function recipients(tenantId: string, audience: FleetAlert["audience"]) {
  const permission = audience === "reports" ? PERMISSIONS.TENANT_FLEET_REPORTS_READ.key : PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key;
  const users = await prisma.tenantUser.findMany({ where: { tenantId, status: "ACTIVE", OR: [{ isOwner: true }, { fleetPermissions: { has: permission } }] }, select: { id: true } });
  return users.map((u) => u.id);
}

async function sentSince(tenantId: string, title: string, since: Date) {
  return !!(await prisma.notificationMessage.findFirst({ where: { tenantId, module: "FLEET", title, createdAt: { gte: since } }, select: { id: true } }));
}

async function runForTenant(tenantId: string, now: Date) {
  const today = businessToday(now);
  const yesterday = { from: new Date(today.getTime() - DAY), to: today };
  const weeklyDue = !(await prisma.notificationMessage.findFirst({ where: { tenantId, module: "FLEET", title: { startsWith: "Product waiting at the depot over" }, createdAt: { gte: new Date(now.getTime() - 7 * DAY + 3_600_000) } }, select: { id: true } }));
  const [exposure, lanes] = await Promise.all([
    weeklyDue ? depotExposure(tenantId, now).catch((err) => (logger.warn({ err, tenantId }, "fleet_alerts_exposure_failed"), null)) : Promise.resolve(null),
    laneAnalytics(tenantId, { from: new Date(today.getTime() - 90 * DAY), to: now }, now).catch((err) => (logger.warn({ err, tenantId }, "fleet_alerts_lanes_failed"), null)),
  ]);
  let sent = 0;
  for (const a of buildFleetAlerts({ exposure, lanes, yesterday, unlifted: { weeklyDue } })) {
    if (await sentSince(tenantId, a.title, today)) continue;
    const userIds = await recipients(tenantId, a.audience);
    if (!userIds.length) continue;
    await notifyInApp({ tenantId, module: "FLEET", title: a.title, body: a.body, userIds, now });
    sent++;
  }
  return sent;
}

/** Job: every active workspace running the fleet module. */
export async function runFleetAlerts(now: Date = new Date()) {
  const tenants = await prisma.tenant.findMany({ where: { status: "ACTIVE", activeModules: { has: "FLEET" } }, select: { id: true } });
  let notices = 0;
  for (const t of tenants) {
    try {
      notices += await runWithContext({ mode: "tenant-admin", tenantId: t.id }, () => runForTenant(t.id, now));
    } catch (err) {
      logger.warn({ err, tenantId: t.id }, "fleet_alerts_failed");
    }
  }
  return { tenants: tenants.length, notices };
}
