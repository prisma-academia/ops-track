import { prisma } from "@/lib/db/client";

/**
 * FLT-009 follow-up: lane P&L, money per lane for finished trips dispatched in
 * the period (same lane grouping as the lane analytics: the trip's lane, else
 * its origin and destination text).
 *
 *   revenue     the drops' expected sales value (totalExpectedAmount). Drops
 *               that are transfers to your own stations still count, as in
 *               the rest of fleet P&L, until D-58 is decided.
 *   product     litres loaded × the order's price + loading cost per litre
 *               (trips without an order have no product cost and are counted
 *               as "unpriced").
 *   haulage     the approved or prepared settlement net when there is one,
 *               else rate × litres loaded; plus onward drop transport the
 *               company bears.
 *   trip cash   driver expenses on the trip (advances are not costs).
 *   margin      revenue − product − haulage − trip cash.
 *
 * Demurrage is reported only (FLT-009), so it is not a cost here.
 */

export type LanePnlTrip = {
  laneKey: string;
  laneLabel: string;
  litresLoaded: number;
  revenue: number;
  productCost: number | null;
  haulage: number;
  tripCash: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Pure: per-lane sums, biggest revenue first, and the totals. */
export function buildLanePnl(trips: LanePnlTrip[]) {
  const map = new Map<string, { key: string; label: string; trips: number; litres: number; revenue: number; productCost: number; haulage: number; tripCash: number; unpriced: number }>();
  for (const t of trips) {
    const g = map.get(t.laneKey) ?? { key: t.laneKey, label: t.laneLabel, trips: 0, litres: 0, revenue: 0, productCost: 0, haulage: 0, tripCash: 0, unpriced: 0 };
    g.trips++;
    g.litres += t.litresLoaded;
    g.revenue += t.revenue;
    g.productCost += t.productCost ?? 0;
    if (t.productCost === null) g.unpriced++;
    g.haulage += t.haulage;
    g.tripCash += t.tripCash;
    map.set(t.laneKey, g);
  }
  const lanes = [...map.values()]
    .map((g) => {
      const margin = g.revenue - g.productCost - g.haulage - g.tripCash;
      return { ...g, litres: r2(g.litres), revenue: r2(g.revenue), productCost: r2(g.productCost), haulage: r2(g.haulage), tripCash: r2(g.tripCash), margin: r2(margin), marginPerLitre: g.litres > 0 ? r2(margin / g.litres) : 0, haulagePerLitre: g.litres > 0 ? r2(g.haulage / g.litres) : 0 };
    })
    .sort((a, b) => b.revenue - a.revenue);
  const sum = (k: "revenue" | "productCost" | "haulage" | "tripCash" | "margin" | "litres") => r2(lanes.reduce((s, l) => s + l[k], 0));
  return { lanes, totals: { trips: trips.length, litres: sum("litres"), revenue: sum("revenue"), productCost: sum("productCost"), haulage: sum("haulage"), tripCash: sum("tripCash"), margin: sum("margin"), unpriced: lanes.reduce((s, l) => s + l.unpriced, 0) } };
}

export type LanePnl = ReturnType<typeof buildLanePnl>;

export async function lanePnl(tenantId: string, range: { from: Date; to: Date }): Promise<LanePnl> {
  const trips = await prisma.transport.findMany({
    where: { tenantId, createdAt: { gte: range.from, lte: range.to }, status: { in: ["COMPLETED", "LOSS"] } },
    take: 5000,
    select: {
      litersCarried: true,
      ratePerLiter: true,
      destination: true,
      originLocation: { select: { name: true } },
      destinationLocation: { select: { name: true } },
      order: { select: { sourceDepot: true, pricePerLitre: true, loadingCostPerLitre: true } },
      lane: { select: { id: true, origin: { select: { name: true } }, destination: { select: { name: true } } } },
      settlement: { select: { feeNet: true } },
      deliveries: { select: { totalExpectedAmount: true, transportCost: true, transportCostBorneBy: true } },
      cashLines: { where: { kind: "EXPENSE", voidedAt: null }, select: { amount: true } },
    },
  });
  return buildLanePnl(
    trips.map((t) => {
      const fallback = `${t.originLocation?.name ?? t.order?.sourceDepot ?? "Unknown origin"} → ${t.destinationLocation?.name ?? t.destination}`;
      const litres = Number(t.litersCarried);
      const onward = t.deliveries.filter((d) => d.transportCostBorneBy === "COMPANY").reduce((s, d) => s + Number(d.transportCost), 0);
      return {
        laneKey: t.lane?.id ?? `text:${fallback.toLowerCase()}`,
        laneLabel: t.lane ? `${t.lane.origin.name} → ${t.lane.destination.name}` : fallback,
        litresLoaded: litres,
        revenue: t.deliveries.reduce((s, d) => s + Number(d.totalExpectedAmount), 0),
        productCost: t.order ? litres * (Number(t.order.pricePerLitre) + Number(t.order.loadingCostPerLitre)) : null,
        haulage: (t.settlement ? Number(t.settlement.feeNet) : litres * Number(t.ratePerLiter)) + onward,
        tripCash: t.cashLines.reduce((s, l) => s + Number(l.amount), 0),
      };
    }),
  );
}
