import type { ProductType } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { buildCostBook, type StationPnlAllocationInput, type StationPnlSaleInput } from "@/lib/station/pnl";

/**
 * PRC-003 (US-6.3): price history and its effect on margin, per station and
 * product. Each price period runs from its effective time to the next
 * price's. Sales (approved, not debt repayments) fall into the period active
 * when their dipping reading was taken (PRC-002 segments: each closing is one
 * price segment, with its own time and price), or, for sales with no reading
 * (manual entries), at midday of their business date. They are costed at the weighted-average
 * landed cost (DM-006, the same cost book as the station P&L). The
 * simulator inputs are the latest price, cost and the last 14 days' volume.
 */

export const MARGIN_WINDOW_DAYS = 180;
const SIM_VOLUME_DAYS = 14;
const DAY = 86_400_000;

export type PriceRow = { id: string; productType: ProductType; pricePerLiter: number; effectiveFrom: Date; change?: { proposedBy: string | null; decidedBy: string | null; reason: string | null; status: string } | null };
/** `at`: when the dipping reading behind the sale was taken (PRC-002 segment end), when there is one. */
type Sale = StationPnlSaleInput & { id: string; at?: Date | null };

export type PricePeriod = {
  priceId: string;
  productType: ProductType;
  pricePerLiter: number;
  previousPrice: number | null;
  from: string;
  to: string | null;
  days: number;
  liters: number;
  revenue: number;
  cost: number;
  margin: number;
  marginPerLiter: number | null;
  litersPerDay: number;
  /** Change against the previous period of the same product. */
  delta: { price: number; marginPerLiter: number | null; litersPerDayPct: number | null } | null;
  uncostedLiters: number;
  change: PriceRow["change"];
};

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const noonOf = (d: Date | string) => new Date(new Date(d).getTime() + DAY / 2).getTime();

/**
 * PRC-003: the price period a sale belongs to (index into `rows`, oldest
 * first), or -1. A sale from a dipping reading is placed by the reading's
 * time. The interim reading taken on a price change is recorded just after
 * the new price starts but sold at the old one, so when the period at that
 * time has another price and the one before matches the sale's price, the
 * sale goes to the one before. Pure.
 */
export function periodIndexOf(rows: { pricePerLiter: number; effectiveFrom: Date }[], sale: { logDate: Date | string; pricePerLiter: unknown; at?: Date | null }): number {
  const t = sale.at ? sale.at.getTime() : noonOf(sale.logDate);
  let idx = -1;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].effectiveFrom.getTime() <= t) idx = i;
    else break;
  }
  if (idx > 0 && sale.at) {
    const price = Number(sale.pricePerLiter ?? 0);
    const same = (a: number) => Math.abs(a - price) < 0.005;
    if (!same(rows[idx].pricePerLiter) && same(rows[idx - 1].pricePerLiter)) idx -= 1;
  }
  return idx;
}

export function pricePeriods(prices: PriceRow[], sales: Sale[], allocations: StationPnlAllocationInput[], now: Date): PricePeriod[] {
  const book = buildCostBook(allocations, sales);
  const out: PricePeriod[] = [];
  const products = [...new Set(prices.map((p) => p.productType))];
  for (const product of products) {
    const rows = prices.filter((p) => p.productType === product && p.effectiveFrom.getTime() <= now.getTime()).sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime());
    const productSales = sales.filter((s) => s.productType === product);
    const periodOf = new Map(productSales.map((s) => [s, periodIndexOf(rows, s)] as const));
    let prev: PricePeriod | null = null;
    rows.forEach((row, i) => {
      const start = row.effectiveFrom.getTime();
      const end = rows[i + 1]?.effectiveFrom.getTime() ?? null;
      const inPeriod = productSales.filter((s) => periodOf.get(s) === i);
      let liters = 0, revenue = 0, cost = 0, uncosted = 0;
      for (const s of inPeriod) {
        const l = Number(s.litersSold ?? 0) || 0;
        liters += l;
        revenue += l * (Number(s.pricePerLiter ?? 0) || 0);
        const unit = book.unitCost(s);
        if (unit === null) uncosted += l;
        else cost += l * unit;
      }
      const days = Math.max(1, ((end ?? now.getTime()) - start) / DAY);
      const costedLiters = liters - uncosted;
      // Margin per litre only over litres with a known cost, so missing receipts don't flatter it.
      const costedRevenue = liters > 0 ? revenue * (costedLiters / liters) : 0;
      const marginPerLiter = costedLiters > 0 ? (costedRevenue - cost) / costedLiters : null;
      const period: PricePeriod = {
        priceId: row.id,
        productType: product,
        pricePerLiter: row.pricePerLiter,
        previousPrice: prev ? prev.pricePerLiter : null,
        from: row.effectiveFrom.toISOString(),
        to: end === null ? null : new Date(end).toISOString(),
        days: round(days, 1),
        liters: round(liters),
        revenue: round(revenue),
        cost: round(cost),
        margin: round(revenue - cost),
        marginPerLiter: marginPerLiter === null ? null : round(marginPerLiter),
        litersPerDay: round(liters / days),
        delta: null,
        uncostedLiters: round(uncosted),
        change: row.change ?? null,
      };
      if (prev) {
        period.delta = {
          price: round(period.pricePerLiter - prev.pricePerLiter),
          marginPerLiter: period.marginPerLiter !== null && prev.marginPerLiter !== null ? round(period.marginPerLiter - prev.marginPerLiter) : null,
          litersPerDayPct: prev.litersPerDay > 0 ? round(((period.litersPerDay - prev.litersPerDay) / prev.litersPerDay) * 100, 1) : null,
        };
      }
      out.push(period);
      prev = period;
    });
  }
  return out.sort((a, b) => b.from.localeCompare(a.from));
}

/** The starting point of the what-if simulator for one product. */
export function simulatorBase(product: ProductType, periods: PricePeriod[], sales: Sale[], allocations: StationPnlAllocationInput[], now: Date) {
  const current = periods.find((p) => p.productType === product && p.to === null) ?? null;
  if (!current) return null;
  const since = now.getTime() - SIM_VOLUME_DAYS * DAY;
  const recent = sales.filter((s) => s.productType === product && noonOf(s.logDate) >= since);
  const litersPerDay = recent.reduce((t, s) => t + (Number(s.litersSold ?? 0) || 0), 0) / SIM_VOLUME_DAYS;
  // Latest unit cost: the cost book's value for the newest sale, else the newest receipt's landed cost.
  const book = buildCostBook(allocations, sales);
  const newest = [...sales].filter((s) => s.productType === product).sort((a, b) => new Date(b.logDate).getTime() - new Date(a.logDate).getTime())[0];
  let unitCost = newest ? book.unitCost(newest) : null;
  if (unitCost === null) {
    const receipt = allocations.filter((a) => a.waybill.productType === product && a.deliveredAt).sort((a, b) => new Date(b.deliveredAt!).getTime() - new Date(a.deliveredAt!).getTime())[0];
    if (receipt) {
      const qty = Number(receipt.litersReceived ?? 0) || Number(receipt.litersToDispense ?? 0);
      unitCost = qty > 0 ? Number(receipt.costPerLiter) + Number(receipt.transportationCost ?? 0) / qty : null;
    }
  }
  return { productType: product, pricePerLiter: current.pricePerLiter, unitCost: unitCost === null ? null : round(unitCost), litersPerDay: round(litersPerDay), volumeDays: SIM_VOLUME_DAYS };
}

export async function priceMarginImpact(tenantId: string, stationId: string, now = new Date()) {
  const station = await prisma.station.findFirst({ where: { id: stationId, tenantId }, select: { id: true, name: true } });
  if (!station) throw new DomainError(404, "not_found", "Station not found.");
  const since = new Date(now.getTime() - MARGIN_WINDOW_DAYS * DAY);
  const [controls, sales, allocations] = await Promise.all([
    prisma.priceControl.findMany({
      where: { tenantId, stationId },
      orderBy: { effectiveFrom: "asc" },
      select: {
        id: true, productType: true, pricePerLiter: true, effectiveFrom: true,
        priceChange: { select: { status: true, reason: true, proposedBy: { select: { firstName: true, lastName: true } }, decidedBy: { select: { firstName: true, lastName: true } } } },
      },
    }),
    prisma.salesLog.findMany({
      where: { tenantId, stationId, status: "APPROVED", isDebtRepayment: false, logDate: { gte: new Date(since.getTime() - DAY) } },
      select: { id: true, stationId: true, productType: true, litersSold: true, pricePerLiter: true, logDate: true, dippingClosing: { select: { recordedAt: true } } },
    }),
    // All receipts (not only the window) so opening stock is costed right.
    prisma.waybillAllocation.findMany({
      where: { tenantId, stationId, deliveredAt: { not: null, lte: now } },
      select: { stationId: true, costPerLiter: true, litersToDispense: true, litersReceived: true, transportationCost: true, deliveredAt: true, waybill: { select: { productType: true } } },
    }),
  ]);
  const person = (u: { firstName: string | null; lastName: string | null } | null) => (u ? [u.firstName, u.lastName].filter(Boolean).join(" ") || null : null);
  // Keep the last price before the window so its period still shows its in-window sales.
  const firstInWindow = controls.findIndex((c) => c.effectiveFrom >= since);
  const kept = firstInWindow <= 0 ? controls : controls.slice(firstInWindow - 1);
  const prices: PriceRow[] = kept.map((c) => ({
    id: c.id,
    productType: c.productType,
    pricePerLiter: Number(c.pricePerLiter),
    effectiveFrom: c.effectiveFrom,
    change: c.priceChange ? { status: c.priceChange.status, reason: c.priceChange.reason, proposedBy: person(c.priceChange.proposedBy), decidedBy: person(c.priceChange.decidedBy) } : null,
  }));
  // PRC-003: a sale made from a dipping reading carries the reading's time (its price segment).
  const saleRows: Sale[] = sales.map(({ dippingClosing, ...s }) => ({ ...s, at: dippingClosing?.recordedAt ?? null }));
  const periods = pricePeriods(prices, saleRows, allocations, now);
  const products = [...new Set(periods.map((p) => p.productType))];
  return {
    station,
    windowDays: MARGIN_WINDOW_DAYS,
    periods,
    simulator: products.map((p) => simulatorBase(p, periods, saleRows, allocations, now)).filter((x): x is NonNullable<typeof x> => x !== null),
  };
}

export type MarginImpact = Awaited<ReturnType<typeof priceMarginImpact>>;
