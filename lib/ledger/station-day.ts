import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { buildCostBook, type StationPnlSaleInput } from "@/lib/station/pnl";
import { money, moneyString, quantity, ZERO_MONEY, type Money } from "@/lib/shared/money";
import type { DaySummary } from "@/lib/station/day";
import { postEvent } from "./events";
import { reverseJournal } from "./post";
import { stationDaySales, type StationDaySalesInput } from "./posting-rules";

/**
 * DM-003 wiring: an approved station day becomes a journal (tenders vs sales,
 * cash short/over, cost of fuel at weighted-average landed cost); reopening
 * it reverses that journal, and approving it again posts a fresh one. Runs
 * from the outbox, so a failure retries without blocking the approval.
 */
const POSTED_STATUSES = ["APPROVED", "LOCKED"] as const;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Cost of the day's approved sales, per product, from all receipts and sales up to the end of that day. */
export async function dayCostOfSales(tenantId: string, stationId: string, businessDate: Date) {
  const [allocations, history] = await Promise.all([
    prisma.waybillAllocation.findMany({
      where: { tenantId, stationId, deliveredAt: { not: null, lt: new Date(businessDate.getTime() + 2 * 86_400_000) } },
      select: { stationId: true, costPerLiter: true, litersToDispense: true, litersReceived: true, transportationCost: true, deliveredAt: true, waybill: { select: { productType: true } } },
    }),
    prisma.salesLog.findMany({
      where: { tenantId, stationId, status: "APPROVED", isDebtRepayment: false, logDate: { lte: businessDate } },
      select: { stationId: true, productType: true, litersSold: true, pricePerLiter: true, logDate: true },
    }),
  ]);
  const sales: StationPnlSaleInput[] = history.map((s) => ({ ...s, productType: s.productType as string }));
  const book = buildCostBook(allocations.map((a) => ({ ...a, waybill: { productType: a.waybill.productType as string } })), sales);
  const day = iso(businessDate);
  const byProduct = new Map<string, { cost: Money; uncostedLitres: number }>();
  for (const s of sales) {
    if (iso(new Date(s.logDate)) !== day) continue;
    const row = byProduct.get(s.productType) ?? { cost: ZERO_MONEY, uncostedLitres: 0 };
    const unit = book.unitCost(s);
    const litres = quantity(String(s.litersSold ?? 0));
    if (unit === null) row.uncostedLitres += litres.toNumber();
    else row.cost = row.cost.plus(money(unit).times(litres));
    byProduct.set(s.productType, row);
  }
  return byProduct;
}

export function salesInputFrom(stationId: string, summary: DaySummary, costs: Map<string, { cost: Money }>): StationDaySalesInput {
  const by = summary.tenders?.byMethod ?? {};
  return {
    stationId,
    products: Object.entries(summary.sales?.byProduct ?? {})
      .filter(([, v]) => money(v.amount ?? 0).gt(0) || quantity(v.litres ?? 0).gt(0))
      .map(([productCode, v]) => ({ productCode, litres: String(v.litres), revenue: moneyString(v.amount ?? 0), cost: moneyString(costs.get(productCode)?.cost ?? 0) })),
    tenders: {
      cash: String(by.CASH ?? 0), pos: String(by.POS ?? 0), transfer: String(by.TRANSFER ?? 0),
      clientAccount: String(by.CLIENT_ACCOUNT ?? 0), creditSale: String(by.CREDIT_SALE ?? 0), voucher: String(by.VOUCHER ?? 0),
    },
  };
}

/**
 * Make the ledger match the day as it is now, whatever order events arrive in:
 * an approved (or locked) day has exactly one live journal, keyed by when it
 * was approved; any other day has none. A reopen reverses; a re-approval
 * reverses the old journal (if still live) and posts the new figures.
 */
export async function syncStationDay(dayId: string) {
  const day = await prisma.stationDay.findUnique({ where: { id: dayId }, select: { id: true, tenantId: true, stationId: true, businessDate: true, status: true, approvedAt: true, summary: true, approvedById: true } });
  if (!day) return { posted: null, reversed: 0 };
  const approved = (POSTED_STATUSES as readonly string[]).includes(day.status) && !!day.approvedAt && !!day.summary;
  const key = approved ? `station-day:${day.id}:${day.approvedAt!.toISOString()}` : null;
  const live = await prisma.journal.findMany({ where: { tenantId: day.tenantId, sourceType: "StationDay", sourceId: day.id, status: "POSTED", reversalOfId: null }, select: { id: true, idempotencyKey: true } });
  let reversed = 0;
  for (const j of live) {
    if (j.idempotencyKey === key) continue;
    await reverseJournal({ tenantId: day.tenantId, journalId: j.id, reason: approved ? "Station day approved again with new figures" : "Station day reopened" });
    reversed++;
  }
  if (!approved || live.some((j) => j.idempotencyKey === key)) return { posted: null, reversed };

  const summary = day.summary as unknown as DaySummary;
  const costs = await dayCostOfSales(day.tenantId, day.stationId, day.businessDate);
  const uncosted = [...costs.values()].reduce((n, c) => n + c.uncostedLitres, 0);
  if (uncosted > 0) logger.warn({ dayId, uncosted }, "ledger_station_day_uncosted_litres");
  const input = salesInputFrom(day.stationId, summary, costs);
  if (!input.products.length && Object.values(input.tenders).every((v) => money(v ?? 0).isZero())) return { posted: null, reversed };
  const posted = await postEvent(stationDaySales(input), {
    tenantId: day.tenantId, businessDate: iso(day.businessDate), idempotencyKey: key!,
    sourceId: day.id, createdById: day.approvedById, description: `Station day ${iso(day.businessDate)}`,
  });
  return { posted, reversed };
}

/** Outbox subscriber for StationDayApproved / StationDayReopened. */
export async function ledgerStationDayEvent(event: { aggregateId: string }) {
  await syncStationDay(event.aggregateId);
}
