import { prisma } from "@/lib/db/client";
import { businessDateOf } from "@/lib/shared/time";

/**
 * COM-004 (US-11.7, US-11.5): consumption per vehicle, misuse flags and how
 * long a prepaid balance will last. The maths is pure (`vehicleUsage`,
 * `burnRate`) so it can be checked without a database.
 */

export const ANALYTICS_DAYS = 30;
const BURN_DAYS = 14;

export type FillPoint = { id: string; vehicleId: string; at: Date; liters: number; amount: number; odometer: number | null };
export type VehicleInfo = { id: string; plateNumber: string; tankCapacity: number };

export type AnomalyKind = "two_fills_one_day" | "over_tank_capacity" | "odometer_went_back";
export type Anomaly = { kind: AnomalyKind; fillId: string; at: string; detail: string };

export type VehicleUsage = {
  vehicleId: string;
  plateNumber: string;
  fills: number;
  liters: number;
  amount: number;
  litersPerDay: number;
  /** Litres per 100 km from consecutive odometer readings, when there are at least two. */
  litersPer100Km: number | null;
  kmCovered: number | null;
  anomalies: Anomaly[];
};

export function vehicleUsage(vehicle: VehicleInfo, fills: FillPoint[], days: number, timeZone: string): VehicleUsage {
  const sorted = fills.filter((f) => f.vehicleId === vehicle.id).sort((a, b) => a.at.getTime() - b.at.getTime());
  const anomalies: Anomaly[] = [];
  const perDay = new Map<string, number>();
  let km = 0;
  let kmLiters = 0;
  let lastOdo: number | null = null;
  for (const f of sorted) {
    const day = businessDateOf(f.at, timeZone);
    const n = (perDay.get(day) ?? 0) + 1;
    perDay.set(day, n);
    if (n === 2) anomalies.push({ kind: "two_fills_one_day", fillId: f.id, at: f.at.toISOString(), detail: `Second fill on ${day}.` });
    if (vehicle.tankCapacity > 0 && f.liters > vehicle.tankCapacity + 1e-9) {
      anomalies.push({ kind: "over_tank_capacity", fillId: f.id, at: f.at.toISOString(), detail: `${f.liters} L into a ${vehicle.tankCapacity} L tank.` });
    }
    if (f.odometer !== null) {
      if (lastOdo !== null) {
        if (f.odometer < lastOdo) {
          anomalies.push({ kind: "odometer_went_back", fillId: f.id, at: f.at.toISOString(), detail: `Odometer ${f.odometer} km after ${lastOdo} km.` });
        } else {
          // Litres put in at this fill replace what was burnt since the last reading.
          km += f.odometer - lastOdo;
          kmLiters += f.liters;
        }
      }
      lastOdo = f.odometer;
    }
  }
  const liters = sorted.reduce((s, f) => s + f.liters, 0);
  return {
    vehicleId: vehicle.id,
    plateNumber: vehicle.plateNumber,
    fills: sorted.length,
    liters: round(liters),
    amount: round(sorted.reduce((s, f) => s + f.amount, 0)),
    litersPerDay: round(liters / Math.max(1, days)),
    litersPer100Km: km > 0 ? round((kmLiters / km) * 100) : null,
    kmCovered: km > 0 ? round(km) : null,
    anomalies,
  };
}

/** Average daily spend over the window and the days a prepaid balance covers at that pace. */
export function burnRate(balance: number, spendInWindow: number, windowDays: number) {
  const perDay = spendInWindow / Math.max(1, windowDays);
  return { perDay: round(perDay), daysLeft: perDay > 0 ? Math.max(0, Math.floor(balance / perDay)) : null };
}

const round = (n: number) => Math.round(n * 100) / 100;

export async function clientAnalytics(tenantId: string, clientId: string, timeZone: string, now = new Date()) {
  const since = new Date(now.getTime() - ANALYTICS_DAYS * 86_400_000);
  const [client, vehicles, orders] = await Promise.all([
    prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { billingModel: true, depositBalance: true } }),
    prisma.clientVehicle.findMany({ where: { tenantId, clientId }, select: { id: true, plateNumber: true, tankCapacity: true, isActive: true }, orderBy: { plateNumber: "asc" } }),
    prisma.clientFuelOrder.findMany({
      where: { tenantId, clientId, status: "DISPENSED", createdAt: { gte: since } },
      select: { id: true, vehicleId: true, dispensedAt: true, createdAt: true, liters: true, totalAmount: true, odometerReading: true },
    }),
  ]);
  const fills: FillPoint[] = orders.map((o) => ({
    id: o.id,
    vehicleId: o.vehicleId,
    at: o.dispensedAt ?? o.createdAt,
    liters: Number(o.liters),
    amount: Number(o.totalAmount),
    odometer: o.odometerReading === null ? null : Number(o.odometerReading),
  }));
  const usage = vehicles
    .map((v) => vehicleUsage({ id: v.id, plateNumber: v.plateNumber, tankCapacity: Number(v.tankCapacity) }, fills, ANALYTICS_DAYS, timeZone))
    .filter((u) => u.fills > 0 || vehicles.find((v) => v.id === u.vehicleId)?.isActive);
  const burnSince = now.getTime() - BURN_DAYS * 86_400_000;
  const recentSpend = fills.filter((f) => f.at.getTime() >= burnSince).reduce((s, f) => s + f.amount, 0);
  const prepaid = client?.billingModel === "PREPAID";
  return {
    days: ANALYTICS_DAYS,
    usage,
    totals: { liters: round(fills.reduce((s, f) => s + f.liters, 0)), amount: round(fills.reduce((s, f) => s + f.amount, 0)), fills: fills.length, anomalies: usage.reduce((s, u) => s + u.anomalies.length, 0) },
    burn: prepaid ? { ...burnRate(Number(client?.depositBalance ?? 0), recentSpend, BURN_DAYS), balance: Number(client?.depositBalance ?? 0), windowDays: BURN_DAYS } : null,
  };
}

/** COM-004: the analytics CSV, one row per vehicle (window totals and flags). */
export const ANALYTICS_CSV_HEADER = ["Vehicle", "Fills", "Litres", "Amount", "Litres per day", "Litres per 100 km", "Km covered", "Flags"] as const;
export async function* analyticsCsvRows(tenantId: string, clientId: string, timeZone: string, now = new Date()): AsyncGenerator<readonly unknown[]> {
  const a = await clientAnalytics(tenantId, clientId, timeZone, now);
  for (const u of a.usage) {
    yield [u.plateNumber, u.fills, u.liters, u.amount, u.litersPerDay, u.litersPer100Km ?? "", u.kmCovered ?? "", u.anomalies.map((x) => x.detail).join("; ")];
  }
}
