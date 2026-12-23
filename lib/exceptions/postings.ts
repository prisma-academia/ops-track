import type { TicketCategory } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { money, moneyString, quantity, quantityString } from "@/lib/shared/money";
import { businessDateOf } from "@/lib/shared/time";
import { getTenantPolicy } from "@/lib/tenant/policy";
import type { DaySummary } from "@/lib/station/day";
import { dayCostOfSales } from "@/lib/ledger/station-day";
import { postEvent } from "@/lib/ledger/events";
import type { Tx } from "@/lib/ledger/post";
import { cashShortageSettled, varianceReclass, type RuleOutput } from "@/lib/ledger/posting-rules";

/**
 * EXC-001 (L13): what a verified resolution posts. "Resolved → Closed:
 * verifier confirms; postings done": the journal is written in the same
 * transaction as the close, so an exception is never closed with its entry
 * missing (or the other way round). Worker-safe (no next/*).
 *
 *   stock variance (dip vs meter)  WRITE_OFF_LOSS  Dr 5200 / Cr 5000 at cost
 *                                  GAIN_ADJUSTMENT Dr 5000 / Cr 4900 at cost
 *                                  METER_ERROR, MEASUREMENT_ERROR: nothing (fixed at the source)
 *   station-day cash shortage      STAFF_RECEIVABLE nothing (the day already booked it to 1210)
 *                                  WRITE_OFF       Dr 6000 / Cr 1210
 *                                  FOUND           Dr 1000 / Cr 1210
 *   cash overage                   nothing (the day booked it to cash over, 4910)
 *
 * The stock book needs no movement: dips set the tank level (DM-005), so the
 * book already shows the litres that are really there.
 */

const POSTED_DAY = ["APPROVED", "LOCKED"];
const DAY_CASH_KEY = /^day:([^:]+):cash$/;

type TicketForPosting = {
  id: string;
  tenantId: string;
  stationId: string;
  category: TicketCategory;
  stationDayId: string | null;
  sourceKey: string | null;
};

type Plan = { rule: RuleOutput; description: string } | { rule: null; note: string };

/** Direction of a dip-vs-meter variance: dip sales above meter sales means fuel left the tank unpumped. */
export const varianceDirection = (varianceVolume: number): "loss" | "gain" => (varianceVolume > 0 ? "loss" : "gain");

/** Resolutions a given exception allows on top of its category's list (direction-aware). */
export async function checkResolutionFits(ticket: { id: string; category: TicketCategory }, resolutionType: string) {
  if (ticket.category !== "INVENTORY_VARIANCE" || (resolutionType !== "WRITE_OFF_LOSS" && resolutionType !== "GAIN_ADJUSTMENT")) return;
  const v = await prisma.varianceLog.findUnique({ where: { ticketId: ticket.id }, select: { varianceVolume: true } });
  if (!v) return;
  const dir = varianceDirection(Number(v.varianceVolume));
  if (dir === "loss" && resolutionType === "GAIN_ADJUSTMENT") throw new DomainError(400, "validation_error", "This variance is a loss (the dips show more fuel gone than the meters pumped). Write it off, or record a meter or measurement error.");
  if (dir === "gain" && resolutionType === "WRITE_OFF_LOSS") throw new DomainError(400, "validation_error", "This variance is a gain (the meters pumped more than the dips show). Book the gain, or record a meter or measurement error.");
}

async function plan(t: TicketForPosting, resolutionType: string): Promise<Plan> {
  if (t.category === "INVENTORY_VARIANCE" && (resolutionType === "WRITE_OFF_LOSS" || resolutionType === "GAIN_ADJUSTMENT")) {
    const v = await prisma.varianceLog.findUnique({
      where: { ticketId: t.id },
      select: { varianceType: true, varianceVolume: true, tank: { select: { productType: true } } },
    });
    if (!v || v.varianceType !== "DIP_VS_METER" || !v.tank || !t.stationDayId) return { rule: null, note: "No dip-vs-meter figures on this exception; nothing posted." };
    const day = await prisma.stationDay.findUnique({ where: { id: t.stationDayId }, select: { businessDate: true, status: true, summary: true } });
    if (!day) return { rule: null, note: "The station day is gone; nothing posted." };
    if (!POSTED_DAY.includes(day.status)) {
      throw new DomainError(409, "exception_posting_blocked", "Approve the station day first: its sales and cost of fuel go into the books on approval, and the variance is valued from them.");
    }
    const product = v.tank.productType as string;
    const costs = await dayCostOfSales(t.tenantId, t.stationId, day.businessDate);
    const soldLitres = quantity(String((day.summary as unknown as DaySummary | null)?.sales?.byProduct?.[product]?.litres ?? 0));
    const cost = costs.get(product)?.cost;
    if (!cost || cost.isZero() || soldLitres.isZero()) {
      throw new DomainError(409, "exception_posting_blocked", `There is no delivery cost for ${product} at this station yet, so the variance can't be valued. Record the delivery that filled the tank first, or resolve it as a meter or measurement error.`);
    }
    const litres = quantity(String(v.varianceVolume)).abs();
    const value = money(cost).dividedBy(soldLitres).times(litres);
    const direction = varianceDirection(Number(v.varianceVolume));
    return {
      rule: varianceReclass({ stationId: t.stationId, productCode: product, litres: quantityString(litres), value: moneyString(value), direction }),
      description: `${direction === "loss" ? "Variance loss" : "Variance gain"}: ${quantityString(litres)} L ${product}`,
    };
  }

  if (t.category === "CASH_DISCREPANCY" && (resolutionType === "WRITE_OFF" || resolutionType === "FOUND")) {
    const m = t.sourceKey ? DAY_CASH_KEY.exec(t.sourceKey) : null;
    if (!m) return { rule: null, note: "Not a station-day cash gap; nothing posted." };
    const day = await prisma.stationDay.findUnique({ where: { id: m[1] }, select: { status: true, summary: true } });
    const shortOver = Number((day?.summary as unknown as DaySummary | null)?.tenders?.shortOver ?? 0);
    if (!day || shortOver >= 0) return { rule: null, note: "Cash over stays in cash over income; nothing posted." };
    if (!POSTED_DAY.includes(day.status)) {
      throw new DomainError(409, "exception_posting_blocked", "Approve the station day first: its shortage goes into the books on approval, and only then can it be written off or cleared.");
    }
    const how = resolutionType === "WRITE_OFF" ? "write_off" : "found";
    return { rule: cashShortageSettled({ stationId: t.stationId, amount: moneyString(Math.abs(shortOver)), how }), description: how === "write_off" ? "Cash shortage written off" : "Cash shortage found" };
  }

  return { rule: null, note: "This resolution posts nothing to the books." };
}

/**
 * Post a verified resolution inside the close transaction. Idempotent per
 * exception (the key is the exception id). Returns the journal id, or null
 * when the resolution posts nothing (or the tenant cut over after this date).
 */
export async function postResolution(tx: Tx, t: TicketForPosting, resolutionType: string, actorId: string, now: Date): Promise<string | null> {
  const p = await plan(t, resolutionType);
  if (!p.rule) return null;
  const policy = await getTenantPolicy(t.tenantId, now);
  const posted = await postEvent(p.rule, {
    tenantId: t.tenantId,
    businessDate: businessDateOf(now, policy.timezone),
    idempotencyKey: `exception:${t.id}:${resolutionType}`,
    sourceId: t.id,
    createdById: actorId,
    description: p.description,
  }, tx);
  return posted?.id ?? null;
}
