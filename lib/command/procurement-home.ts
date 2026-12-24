import { depotExposure, type Exposure } from "@/lib/fleet/depot-exposure";

/**
 * UX-004 sweep (`11` §3.3): the procurement part of a role home. For people
 * who read fleet reports, Today shows the depot stock and exposure headline
 * (FLT-008): product bought but not lifted, money paid ahead of lifting,
 * product on trucks now and supplier credit notes, plus the depots holding
 * the most and how much of it has waited over 30 days. Read-only; every
 * figure opens the Depot stock & exposure page.
 */
export const STALE_DEPOT_DAYS = 30;

export type ProcurementHome = {
  atDepotLitres: number;
  atDepotValue: number;
  paidNotLifted: number;
  inTransitLitres: number;
  inTransitValue: number;
  creditValue: number;
  staleLitres: number;
  staleOrders: number;
  depots: { depot: string; productType: string; litres: number; value: number; oldestDays: number }[];
};

/** Pure: the home summary from a full exposure (null when there is nothing to show). */
export function procurementSummary(x: Pick<Exposure, "totals" | "depots" | "orders">, top = 3): ProcurementHome | null {
  const t = x.totals;
  if (t.atDepotLitres <= 0 && t.paidNotLifted <= 0 && t.inTransitLitres <= 0 && t.creditValue <= 0) return null;
  const stale = x.orders.filter((o) => o.unlifted > 0 && o.ageDays > STALE_DEPOT_DAYS);
  return {
    atDepotLitres: t.atDepotLitres,
    atDepotValue: t.atDepotValue,
    paidNotLifted: t.paidNotLifted,
    inTransitLitres: t.inTransitLitres,
    inTransitValue: t.inTransitValue,
    creditValue: t.creditValue,
    staleLitres: Math.round(stale.reduce((s, o) => s + o.unlifted, 0) * 100) / 100,
    staleOrders: stale.length,
    depots: x.depots.filter((d) => d.unlifted > 0).slice(0, top).map((d) => ({ depot: d.depot, productType: d.productType, litres: d.unlifted, value: d.unliftedValue, oldestDays: d.oldestDays })),
  };
}

export async function procurementHome(tenantId: string, now = new Date()): Promise<ProcurementHome | null> {
  return procurementSummary(await depotExposure(tenantId, now));
}
