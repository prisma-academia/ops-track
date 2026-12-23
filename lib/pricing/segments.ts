import { prisma } from "@/lib/db/client";
import { EXCEPTION_RULES } from "@/lib/exceptions/rules";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { notifyInApp } from "@/lib/notifications/in-app";
import { findPriceAt, pricesMatch } from "./current-price";

/**
 * PRC-002 (US-6.2, W4): price segments inside a dipping session.
 *
 * A session sells at the price it opened with. Each closing records the
 * price it charged (appliedPrice); a PRICE_CHANGE closing is the interim
 * reading taken when the price changed, and its newPricePerLiter starts the
 * next segment. The new price always comes from Price Control on the
 * server, never from the device.
 */

type SessionLike = {
  tenantId: string;
  stationId: string;
  pricePerLiter: unknown;
  openedAt: Date;
  tank: { productType: "PMS" | "AGO" | "DPK" | "LPG" };
  /** Newest first. */
  closings: { newPricePerLiter: unknown; recordedAt: Date }[];
};

export function segmentOf(session: SessionLike) {
  const last = session.closings[0];
  const price = last?.newPricePerLiter != null ? Number(last.newPricePerLiter) : Number(session.pricePerLiter);
  return { price, since: last?.recordedAt ?? session.openedAt };
}

export type PendingPriceChange = { from: number; to: number; effectiveFrom: Date };

/** The price changed since this segment started: an interim reading is due. */
export async function pendingPriceChange(session: SessionLike, now = new Date()): Promise<PendingPriceChange | null> {
  const seg = segmentOf(session);
  const current = await findPriceAt(prisma, { tenantId: session.tenantId, stationId: session.stationId, productType: session.tank.productType, at: now });
  if (!current || pricesMatch(current.pricePerLiter, seg.price)) return null;
  return { from: seg.price, to: current.pricePerLiter, effectiveFrom: current.effectiveFrom };
}

/** A closing that crossed a price change without the interim reading: raise it for the reviewer (once per closing). */
export async function flagMissedSegment(input: { tenantId: string; stationId: string; closingId: string; raisedById: string; tankName: string; change: PendingPriceChange }) {
  const at = input.change.effectiveFrom.toLocaleString("en-NG", { timeZone: "Africa/Lagos", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;
  await prisma.ticket.upsert({
    where: { sourceKey: `price-segment:${input.closingId}` },
    update: {},
    create: {
      tenantId: input.tenantId,
      stationId: input.stationId,
      raisedById: input.raisedById,
      category: "CASH_DISCREPANCY",
      severity: EXCEPTION_RULES.CASH_DISCREPANCY.severity,
      origin: "SYSTEM",
      title: `${input.tankName}: price changed without an interim reading`,
      description: `The price moved from ${naira(input.change.from)} to ${naira(input.change.to)} at ${at}, but no price-change reading was taken. All litres in this reading were charged at ${naira(input.change.from)}; check the expected cash before approving the day.`,
      status: "OPEN",
      sourceKey: `price-segment:${input.closingId}`,
    },
  });
}

/**
 * Job: when an approved price takes effect, tell the people at stations with
 * an open session for that product to take an interim reading. Runs often;
 * each change is announced once.
 */
export async function announceEffectivePrices(now = new Date()) {
  const due = await prisma.priceChange.findMany({
    where: { status: "APPROVED", effectNoticeAt: null, effectiveFrom: { lte: now, gte: new Date(now.getTime() - 24 * 3_600_000) } },
    select: { id: true, tenantId: true, stationId: true, productType: true, pricePerLiter: true, station: { select: { name: true } } },
    take: 500,
  });
  let notified = 0;
  for (const c of due) {
    const claimed = await prisma.priceChange.updateMany({ where: { id: c.id, effectNoticeAt: null }, data: { effectNoticeAt: now } });
    if (!claimed.count) continue;
    // Only sessions still running at a different price need a reading.
    const open = await prisma.dippingSession.findMany({
      where: { tenantId: c.tenantId, stationId: c.stationId, status: "OPEN", tank: { productType: c.productType } },
      select: { pricePerLiter: true, openedAt: true, closings: { orderBy: { recordedAt: "desc" }, take: 1, select: { newPricePerLiter: true, recordedAt: true } } },
    });
    if (!open.some((o) => !pricesMatch(segmentOf({ ...o, tenantId: c.tenantId, stationId: c.stationId, tank: { productType: c.productType } }).price, Number(c.pricePerLiter)))) continue;
    const users = await prisma.tenantUser.findMany({
      where: {
        tenantId: c.tenantId,
        status: "ACTIVE",
        OR: [{ stations: { some: { id: c.stationId } } }, { isOwner: true }],
        AND: [{ OR: [{ isOwner: true }, { stationPermissions: { has: PERMISSIONS.TENANT_DIPPINGS_WRITE.key } }] }],
      },
      select: { id: true },
    });
    await notifyInApp({
      tenantId: c.tenantId,
      module: "STATION",
      title: `${c.station.name}: ${c.productType} is now ₦${Number(c.pricePerLiter).toLocaleString("en-NG")}/L`,
      body: `Take a price-change reading on every open ${c.productType} tank now, so litres sold before and after the change are charged at the right price.`,
      userIds: users.map((u) => u.id),
    });
    notified++;
  }
  return { due: due.length, notified };
}
