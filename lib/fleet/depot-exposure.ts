import { prisma } from "@/lib/db/client";
import { trialBalance } from "@/lib/ledger/post";

/**
 * FLT-008 (US-8.4, `13` F5): depot stock and exposure.
 *
 *   - At the depot: litres ordered (less the supplier's shortage) not yet
 *     loaded on a trip, at order cost (price + loading per litre), aged from
 *     the order date. Paid, not lifted = what the supplier holds of our money
 *     beyond the product already lifted.
 *   - Supplier credit notes: the shortage the supplier owes us for, at the
 *     order price.
 *   - In transit: product still on trucks (loaded − dropped + returned −
 *     logged losses) on trips under way, at order cost.
 *
 * The figures come from orders, trips and deliveries (the same rules as the
 * DM-009 opening balances, 1310/1320), and the page shows the ledger balances
 * of the same accounts beside them, so a gap between the two is visible.
 */

export const AGE_BUCKETS = [
  { key: "d0_7", label: "0–7 days", max: 7 },
  { key: "d8_30", label: "8–30 days", max: 30 },
  { key: "d31_60", label: "31–60 days", max: 60 },
  { key: "d60p", label: "Over 60 days", max: Infinity },
] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number]["key"];

export type ExposureOrderInput = {
  id: string;
  reference: string | null;
  productType: string;
  litersOrdered: number;
  supplierShortageLiters: number;
  pricePerLitre: number;
  loadingCostPerLitre: number;
  paymentPaid: number;
  sourceDepot: string | null;
  supplier: string | null;
  createdAt: Date;
  liftedLiters: number;
};

export type ExposureTripInput = {
  id: string;
  orderId: string | null;
  reference: string | null;
  truck: string | null;
  destination: string;
  productType: string | null;
  litersCarried: number;
  litersDropped: number;
  litersReturned: number;
  litersLost: number;
  unitCost: number | null;
  departedAt: Date;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const DAY = 86_400_000;

export function ageBucket(days: number): AgeBucket {
  return AGE_BUCKETS.find((b) => days <= b.max)!.key;
}

/** Pure: the exposure figures from orders and trips (unit-testable). */
export function buildExposure(orders: ExposureOrderInput[], trips: ExposureTripInput[], now: Date) {
  const depotRows = orders
    .map((o) => {
      const unitCost = o.pricePerLitre + o.loadingCostPerLitre;
      const due = Math.max(0, o.litersOrdered - o.supplierShortageLiters);
      const unlifted = Math.max(0, due - o.liftedLiters);
      const liftedValue = o.liftedLiters * o.pricePerLitre;
      const paidNotLifted = Math.max(0, o.paymentPaid - liftedValue);
      const owedToSupplier = Math.max(0, liftedValue - o.paymentPaid);
      const ageDays = Math.max(0, Math.floor((now.getTime() - o.createdAt.getTime()) / DAY));
      return {
        orderId: o.id,
        reference: o.reference,
        depot: o.sourceDepot?.trim() || "No depot named",
        supplier: o.supplier?.trim() || "Supplier not named",
        productType: o.productType,
        ordered: o.litersOrdered,
        lifted: o.liftedLiters,
        unlifted: r2(unlifted),
        unliftedValue: r2(unlifted * unitCost),
        paid: r2(o.paymentPaid),
        paidNotLifted: r2(paidNotLifted),
        owedToSupplier: r2(owedToSupplier),
        creditLitres: r2(o.supplierShortageLiters),
        creditValue: r2(o.supplierShortageLiters * o.pricePerLitre),
        ageDays,
        bucket: ageBucket(ageDays),
      };
    })
    .filter((r) => r.unlifted > 0 || r.paidNotLifted > 0 || r.creditLitres > 0);

  const byDepot = new Map<string, { depot: string; productType: string; unlifted: number; unliftedValue: number; paidNotLifted: number; orders: number; oldestDays: number }>();
  for (const r of depotRows) {
    if (r.unlifted <= 0 && r.paidNotLifted <= 0) continue;
    const k = `${r.depot}|${r.productType}`;
    const g = byDepot.get(k) ?? { depot: r.depot, productType: r.productType, unlifted: 0, unliftedValue: 0, paidNotLifted: 0, orders: 0, oldestDays: 0 };
    g.unlifted = r2(g.unlifted + r.unlifted);
    g.unliftedValue = r2(g.unliftedValue + r.unliftedValue);
    g.paidNotLifted = r2(g.paidNotLifted + r.paidNotLifted);
    g.orders += 1;
    g.oldestDays = Math.max(g.oldestDays, r.ageDays);
    byDepot.set(k, g);
  }

  const ageing = AGE_BUCKETS.map((b) => {
    const rows = depotRows.filter((r) => r.bucket === b.key && r.unlifted > 0);
    return { key: b.key, label: b.label, litres: r2(rows.reduce((s, r) => s + r.unlifted, 0)), value: r2(rows.reduce((s, r) => s + r.unliftedValue, 0)), orders: rows.length };
  });

  const transitRows = trips
    .map((t) => {
      const onTruck = Math.max(0, t.litersCarried - t.litersDropped + t.litersReturned - t.litersLost);
      return {
        transportId: t.id,
        orderId: t.orderId,
        reference: t.reference,
        truck: t.truck,
        destination: t.destination,
        productType: t.productType ?? "PMS",
        loaded: t.litersCarried,
        onTruck: r2(onTruck),
        value: t.unitCost === null ? null : r2(onTruck * t.unitCost),
        daysOnRoad: Math.max(0, Math.floor((now.getTime() - t.departedAt.getTime()) / DAY)),
      };
    })
    .filter((t) => t.onTruck > 0);

  const credits = depotRows.filter((r) => r.creditLitres > 0);
  const totals = {
    atDepotLitres: r2(depotRows.reduce((s, r) => s + r.unlifted, 0)),
    atDepotValue: r2(depotRows.reduce((s, r) => s + r.unliftedValue, 0)),
    paidNotLifted: r2(depotRows.reduce((s, r) => s + r.paidNotLifted, 0)),
    owedToSupplier: r2(depotRows.reduce((s, r) => s + r.owedToSupplier, 0)),
    inTransitLitres: r2(transitRows.reduce((s, t) => s + t.onTruck, 0)),
    inTransitValue: r2(transitRows.reduce((s, t) => s + (t.value ?? 0), 0)),
    inTransitUnpriced: transitRows.filter((t) => t.value === null).length,
    creditLitres: r2(credits.reduce((s, r) => s + r.creditLitres, 0)),
    creditValue: r2(credits.reduce((s, r) => s + r.creditValue, 0)),
  };
  return {
    totals,
    depots: [...byDepot.values()].sort((a, b) => b.unliftedValue - a.unliftedValue),
    ageing,
    orders: depotRows.filter((r) => r.unlifted > 0 || r.paidNotLifted > 0).sort((a, b) => b.ageDays - a.ageDays),
    credits,
    transit: transitRows.sort((a, b) => b.daysOnRoad - a.daysOnRoad),
  };
}

export type Exposure = ReturnType<typeof buildExposure> & { books: { code: string; name: string; balance: number }[] };

/** FLT-008: exposure for the tenant now, with the ledger balances of the same accounts. */
export async function depotExposure(tenantId: string, now = new Date()): Promise<Exposure> {
  const [orders, trips, tb] = await Promise.all([
    prisma.order.findMany({
      where: { tenantId, status: { notIn: ["CANCELLED", "REJECTED", "DRAFT"] } },
      select: {
        id: true, reference: true, productType: true, litersOrdered: true, supplierShortageLiters: true, pricePerLitre: true, loadingCostPerLitre: true,
        paymentPaid: true, sourceDepot: true, supplier: true, supplierRecord: { select: { name: true } }, createdAt: true,
        transports: { where: { status: { not: "CANCELLED" } }, select: { litersCarried: true } },
      },
    }),
    prisma.transport.findMany({
      where: { tenantId, status: "IN_TRANSIT" },
      select: {
        id: true, orderId: true, destination: true, productType: true, litersCarried: true, litersLost: true, createdAt: true, departedAt: true,
        oneTimeTruckPlate: true, truck: { select: { name: true, plateNumber: true } },
        order: { select: { reference: true, productType: true, pricePerLitre: true, loadingCostPerLitre: true } },
        deliveries: { select: { litersDespatched: true, litersReturned: true } },
      },
    }),
    trialBalance(tenantId).catch(() => ({ rows: [] as { code: string; name: string; balance: string }[] })),
  ]);

  const built = buildExposure(
    orders.map((o) => ({
      id: o.id,
      reference: o.reference,
      productType: String(o.productType),
      litersOrdered: Number(o.litersOrdered),
      supplierShortageLiters: Number(o.supplierShortageLiters),
      pricePerLitre: Number(o.pricePerLitre),
      loadingCostPerLitre: Number(o.loadingCostPerLitre),
      paymentPaid: Number(o.paymentPaid),
      sourceDepot: o.sourceDepot,
      supplier: o.supplierRecord?.name ?? o.supplier,
      createdAt: o.createdAt,
      liftedLiters: o.transports.reduce((s, t) => s + Number(t.litersCarried), 0),
    })),
    trips.map((t) => ({
      id: t.id,
      orderId: t.orderId,
      reference: t.order?.reference ?? null,
      truck: t.truck ? `${t.truck.name}${t.truck.plateNumber ? ` (${t.truck.plateNumber})` : ""}` : t.oneTimeTruckPlate,
      destination: t.destination,
      productType: t.productType ? String(t.productType) : t.order ? String(t.order.productType) : null,
      litersCarried: Number(t.litersCarried),
      litersDropped: t.deliveries.reduce((s, d) => s + Number(d.litersDespatched), 0),
      litersReturned: t.deliveries.reduce((s, d) => s + Number(d.litersReturned), 0),
      litersLost: Number(t.litersLost),
      unitCost: t.order ? Number(t.order.pricePerLitre) + Number(t.order.loadingCostPerLitre) : null,
      departedAt: t.departedAt ?? t.createdAt,
    })),
    now,
  );
  const books = tb.rows.filter((r) => ["1310", "1320", "1400"].includes(r.code)).map((r) => ({ code: r.code, name: r.name, balance: Number(r.balance) }));
  return { ...built, books };
}
