import { Prisma, type ProductType, type StockTransferStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hasPermission, PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { EXCEPTION_RULES, dueAtFor } from "@/lib/exceptions/rules";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { StockMovementService } from "./stock-movement-service";

/**
 * INV-003 (US-5.6): inter-station transfers, so stock moved between two of
 * the tenant's stations doesn't look like a loss at one and a gain at the
 * other.
 *
 *   send     → IN_TRANSIT: the source tank's book goes down (TRANSFER −litres)
 *   receive  → RECEIVED:   the destination tank's book goes up by what arrived
 *                          (TRANSFER +litres); variance = received − sent
 *   cancel   → CANCELLED:  only while in transit; the litres go back to the
 *                          source tank (TRANSFER +litres, "StockTransferReturn")
 *
 * A shortage beyond the product's transit-loss tolerance (TEN-003 policy)
 * raises an INVENTORY_VARIANCE exception at the receiving station. Sold-litre
 * arithmetic between two dips counts transfers like receipts (see
 * lib/dipping/receipts.ts), and the day's tank sheet shows them.
 */

export type SendTransferInput = {
  fromTankId: string;
  toStationId: string;
  toTankId?: string | null;
  litres: number;
  sentAt?: Date | null;
  reference?: string | null;
  note?: string | null;
};

export type ReceiveTransferInput = { toTankId?: string | null; litresReceived: number; receivedAt?: Date | null; note?: string | null };

const r2 = (v: number) => Math.round(v * 100) / 100;
const n = (v: unknown) => Number(v ?? 0);
const fmtL = (v: number) => `${v.toLocaleString("en-NG", { maximumFractionDigits: 2 })} L`;

/** Variance of a receipt against what was sent, and whether it is within the tolerance (pure). */
export function transferVariance(sent: number, received: number, tolerancePct: number) {
  const variance = r2(received - sent);
  const allowed = r2((sent * tolerancePct) / 100);
  // Only a shortage is limited: more arriving than was sent is a measurement question, flagged the same way.
  const withinTolerance = Math.abs(variance) <= allowed + 0.005;
  return { variance, allowed, withinTolerance };
}

async function tankAt(tenantId: string, tankId: string) {
  const tank = await prisma.tank.findFirst({
    where: { id: tankId, tenantId },
    select: { id: true, name: true, stationId: true, productType: true, capacity: true, currentLiters: true, status: true, station: { select: { name: true } } },
  });
  if (!tank) throw new DomainError(404, "not_found", "Tank not found.");
  return tank;
}

function checkDestinationTank(tank: { productType: ProductType; stationId: string; capacity: Prisma.Decimal; currentLiters: Prisma.Decimal; status: string }, product: ProductType, stationId: string, litres: number) {
  if (tank.stationId !== stationId) throw new DomainError(400, "validation_error", "Choose a tank at the receiving station.");
  if (tank.productType !== product) throw new DomainError(400, "product_mismatch", `That tank holds ${tank.productType}; this transfer is ${product}.`);
  if (tank.status !== "ACTIVE") throw new DomainError(400, "validation_error", "That tank is not active.");
  if (n(tank.currentLiters) + litres > n(tank.capacity) + 0.005) {
    throw new DomainError(400, "capacity_exceeded", `The tank has room for ${fmtL(Math.max(0, n(tank.capacity) - n(tank.currentLiters)))} by its book level.`);
  }
}

/** Sending and receiving are station-day work (checked here too: the sync path has no per-command route guard). */
function assertOperate(actor: TenantActor) {
  if (!hasPermission(actor, PERMISSIONS.TENANT_STATION_DAY_OPERATE.key)) throw new DomainError(403, "forbidden", "You don't have permission to do that.");
}

export async function sendTransfer(actor: TenantActor, input: SendTransferInput) {
  assertOperate(actor);
  if (!(input.litres > 0)) throw new DomainError(400, "validation_error", "Enter the litres sent.");
  const from = await tankAt(actor.tenantId, input.fromTankId);
  if (from.stationId === input.toStationId) throw new DomainError(400, "validation_error", "Choose a different station to send to. Moving product between tanks of one station is a stock adjustment.");
  const toStation = await prisma.station.findFirst({ where: { id: input.toStationId, tenantId: actor.tenantId }, select: { id: true } });
  if (!toStation) throw new DomainError(404, "not_found", "Receiving station not found.");
  if (input.toTankId) checkDestinationTank(await tankAt(actor.tenantId, input.toTankId), from.productType, input.toStationId, 0);
  const sentAt = input.sentAt ?? new Date();
  if (sentAt.getTime() > Date.now() + 5 * 60_000) throw new DomainError(400, "validation_error", "The time sent can't be in the future.");

  return prisma.$transaction(async (tx) => {
    const fresh = await tx.tank.findUniqueOrThrow({ where: { id: from.id }, select: { currentLiters: true } });
    if (n(fresh.currentLiters) + 0.005 < input.litres) {
      throw new DomainError(409, "insufficient_stock", `${from.name} has ${fmtL(n(fresh.currentLiters))} by its book level. Take a dip first if that is out of date.`);
    }
    const transfer = await tx.stockTransfer.create({
      data: {
        tenantId: actor.tenantId,
        productType: from.productType,
        fromStationId: from.stationId,
        fromTankId: from.id,
        toStationId: input.toStationId,
        toTankId: input.toTankId || null,
        litresSent: input.litres,
        reference: input.reference?.trim() || null,
        note: input.note?.trim() || null,
        sentAt,
        sentById: actor.userId,
      },
    });
    await StockMovementService.recordTransfer(
      tx as never,
      { tenantId: actor.tenantId, stationId: from.stationId, tankId: from.id, productType: from.productType, quantity: -input.litres, referenceId: transfer.id, notes: `Transfer out${transfer.reference ? ` (${transfer.reference})` : ""}`, recordedById: actor.userId, recordedAt: sentAt },
      "StockTransferOut",
    );
    return transfer;
  });
}

export async function receiveTransfer(actor: TenantActor, id: string, input: ReceiveTransferInput) {
  assertOperate(actor);
  const t = await prisma.stockTransfer.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!t) throw new DomainError(404, "not_found", "Transfer not found.");
  if (t.status !== "IN_TRANSIT") throw new DomainError(409, "invalid_transition", "This transfer is no longer in transit.");
  if (!(input.litresReceived >= 0)) throw new DomainError(400, "validation_error", "Enter the litres received.");
  const toTankId = input.toTankId || t.toTankId;
  if (!toTankId) throw new DomainError(400, "validation_error", "Choose the tank the product went into.");
  const toTank = await tankAt(actor.tenantId, toTankId);
  checkDestinationTank(toTank, t.productType, t.toStationId, input.litresReceived);
  const receivedAt = input.receivedAt ?? new Date();
  if (receivedAt < t.sentAt) throw new DomainError(400, "validation_error", "It can't be received before it was sent.");

  const policy = await getTenantPolicy(actor.tenantId, receivedAt);
  const tolerancePct = (policy.tolerances.transitLossPct as Record<string, number>)[t.productType] ?? 0.5;
  const v = transferVariance(n(t.litresSent), input.litresReceived, tolerancePct);
  const note = input.note?.trim() || null;
  if (!v.withinTolerance && !note) {
    throw new DomainError(409, "explanation_required", `${fmtL(Math.abs(v.variance))} ${v.variance < 0 ? "short" : "over"} is beyond the ${tolerancePct}% tolerance (${fmtL(v.allowed)}). Say what happened.`);
  }

  return prisma.$transaction(async (tx) => {
    const claimed = await tx.stockTransfer.updateMany({
      where: { id: t.id, status: "IN_TRANSIT" },
      data: {
        status: "RECEIVED",
        toTankId,
        litresReceived: input.litresReceived,
        varianceLitres: v.variance,
        tolerancePct,
        withinTolerance: v.withinTolerance,
        receivedAt,
        receivedById: actor.userId,
        receiveNote: note,
      },
    });
    if (claimed.count !== 1) throw new DomainError(409, "invalid_transition", "This transfer was received or cancelled by someone else.");
    if (input.litresReceived > 0) {
      await StockMovementService.recordTransfer(
        tx as never,
        { tenantId: actor.tenantId, stationId: t.toStationId, tankId: toTankId, productType: t.productType, quantity: input.litresReceived, referenceId: t.id, notes: `Transfer in${t.reference ? ` (${t.reference})` : ""}`, recordedById: actor.userId, recordedAt: receivedAt },
        "StockTransferIn",
      );
    }
    let ticketId: string | null = null;
    if (!v.withinTolerance) {
      const now = new Date();
      const severity = EXCEPTION_RULES.INVENTORY_VARIANCE.severity;
      const ticket = await tx.ticket.create({
        data: {
          tenantId: actor.tenantId,
          stationId: t.toStationId,
          raisedById: actor.userId,
          category: "INVENTORY_VARIANCE",
          severity,
          dueAt: dueAtFor(severity, now),
          origin: "SYSTEM",
          title: `Transfer ${v.variance < 0 ? "short" : "over"} by ${fmtL(Math.abs(v.variance))} (${t.productType})`,
          description: `Sent ${fmtL(n(t.litresSent))} on ${t.sentAt.toISOString().slice(0, 10)}${t.reference ? ` (${t.reference})` : ""}; received ${fmtL(input.litresReceived)} into ${toTank.name}. Tolerance ${tolerancePct}% (${fmtL(v.allowed)}). Receiver's note: ${note}`,
          status: "OPEN",
          sourceKey: `stock-transfer:${t.id}`,
        },
        select: { id: true },
      });
      ticketId = ticket.id;
      await tx.stockTransfer.update({ where: { id: t.id }, data: { ticketId } });
    }
    return { id: t.id, status: "RECEIVED" as StockTransferStatus, varianceLitres: v.variance, withinTolerance: v.withinTolerance, tolerancePct, ticketId };
  });
}

export async function cancelTransfer(actor: TenantActor, id: string, reason: string) {
  const t = await prisma.stockTransfer.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!t) throw new DomainError(404, "not_found", "Transfer not found.");
  if (t.status !== "IN_TRANSIT") throw new DomainError(409, "invalid_transition", "Only a transfer still in transit can be cancelled.");
  if (t.sentById !== actor.userId && !actor.isOwner) throw new DomainError(403, "forbidden", "Only the person who sent it (or the owner) can cancel it.");
  if (!reason.trim()) throw new DomainError(400, "reason_required", "Say why the transfer is cancelled.");
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.stockTransfer.updateMany({
      where: { id: t.id, status: "IN_TRANSIT" },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: actor.userId, cancelReason: reason.trim() },
    });
    if (claimed.count !== 1) throw new DomainError(409, "invalid_transition", "This transfer was received or cancelled by someone else.");
    await StockMovementService.recordTransfer(
      tx as never,
      { tenantId: actor.tenantId, stationId: t.fromStationId, tankId: t.fromTankId, productType: t.productType, quantity: n(t.litresSent), referenceId: t.id, notes: `Transfer cancelled: ${reason.trim()}`, recordedById: actor.userId },
      "StockTransferReturn",
    );
    return { id: t.id, status: "CANCELLED" as StockTransferStatus };
  });
}

/** Transfers touching the tenant's stations (optionally one station), newest first, with names resolved. */
export async function listTransfers(tenantId: string, opts: { stationId?: string | null; status?: StockTransferStatus | null; take?: number } = {}) {
  const where: Prisma.StockTransferWhereInput = { tenantId };
  if (opts.stationId) where.OR = [{ fromStationId: opts.stationId }, { toStationId: opts.stationId }];
  if (opts.status) where.status = opts.status;
  const rows = await prisma.stockTransfer.findMany({
    where,
    orderBy: { sentAt: "desc" },
    take: Math.min(opts.take ?? 100, 200),
    include: {
      fromStation: { select: { name: true } },
      fromTank: { select: { name: true } },
      toStation: { select: { name: true } },
      toTank: { select: { name: true } },
    },
  });
  const ids = [...new Set(rows.flatMap((r) => [r.sentById, r.receivedById, r.cancelledById]).filter((x): x is string => !!x))];
  const users = ids.length ? await prisma.tenantUser.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [];
  const name = new Map(users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email]));
  const who = (id: string | null) => (id ? (name.get(id) ?? "Former user") : null);
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    product: r.productType,
    from: { stationId: r.fromStationId, station: r.fromStation.name, tankId: r.fromTankId, tank: r.fromTank.name },
    to: { stationId: r.toStationId, station: r.toStation.name, tankId: r.toTankId, tank: r.toTank?.name ?? null },
    litresSent: n(r.litresSent),
    litresReceived: r.litresReceived == null ? null : n(r.litresReceived),
    varianceLitres: r.varianceLitres == null ? null : n(r.varianceLitres),
    tolerancePct: r.tolerancePct == null ? null : n(r.tolerancePct),
    withinTolerance: r.withinTolerance,
    reference: r.reference,
    note: r.note,
    receiveNote: r.receiveNote,
    cancelReason: r.cancelReason,
    ticketId: r.ticketId,
    sentAt: r.sentAt,
    sentBy: who(r.sentById),
    receivedAt: r.receivedAt,
    receivedBy: who(r.receivedById),
    cancelledAt: r.cancelledAt,
    cancelledBy: who(r.cancelledById),
    sentById: r.sentById,
  }));
}

/** Stations and their active tanks, for the send and receive forms. */
export async function transferOptions(tenantId: string) {
  const stations = await prisma.station.findMany({
    where: { tenantId },
    orderBy: { name: "asc" },
    select: { id: true, name: true, tanks: { where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true, productType: true, capacity: true, currentLiters: true } } },
  });
  return stations.map((s) => ({ id: s.id, name: s.name, tanks: s.tanks.map((t) => ({ id: t.id, name: t.name, product: t.productType, capacity: n(t.capacity), bookLitres: n(t.currentLiters) })) }));
}

type TransferRow = {
  fromTankId: string;
  toTankId: string | null;
  status: StockTransferStatus;
  litresSent: unknown;
  litresReceived: unknown;
  sentAt: Date;
  receivedAt: Date | null;
  cancelledAt: Date | null;
};

/**
 * INV-003: transfers as receipt-shaped rows (after − before = litres in), for
 * the admin lists that sum receipts over rows already loaded
 * (`receiptLitresFromRows`). Out when sent, back when cancelled, in when
 * received: the same arithmetic as `netTransferLitres`, so a transfer out
 * isn't shown as litres sold.
 */
export function transferReceiptRows(rows: TransferRow[]) {
  const out: { tankId: string; beforeLiters: number; afterLiters: number; dischargedAt: Date }[] = [];
  for (const t of rows) {
    out.push({ tankId: t.fromTankId, beforeLiters: n(t.litresSent), afterLiters: 0, dischargedAt: t.sentAt });
    if (t.status === "CANCELLED" && t.cancelledAt) out.push({ tankId: t.fromTankId, beforeLiters: 0, afterLiters: n(t.litresSent), dischargedAt: t.cancelledAt });
    if (t.status === "RECEIVED" && t.toTankId && t.receivedAt) out.push({ tankId: t.toTankId, beforeLiters: 0, afterLiters: n(t.litresReceived), dischargedAt: t.receivedAt });
  }
  return out;
}

/** The tenant's transfers as `transferReceiptRows` (admin dipping lists). */
export async function loadTransferReceiptRows(tenantId: string) {
  const rows = await prisma.stockTransfer.findMany({
    where: { tenantId },
    select: { fromTankId: true, toTankId: true, status: true, litresSent: true, litresReceived: true, sentAt: true, receivedAt: true, cancelledAt: true },
  });
  return transferReceiptRows(rows);
}

/**
 * Net litres transferred into a tank (in − out) in (after, upTo]: out at the
 * time sent, back again when a transfer is cancelled, in when received. Used
 * where sold litres are worked out between two readings.
 */
export async function netTransferLitres(db: Pick<typeof prisma, "stockTransfer">, input: { tenantId: string; tankId: string; after: Date; upTo: Date }) {
  const window = { gt: input.after, lte: input.upTo };
  const [out, returned, received] = await Promise.all([
    db.stockTransfer.aggregate({ where: { tenantId: input.tenantId, fromTankId: input.tankId, sentAt: window }, _sum: { litresSent: true } }),
    db.stockTransfer.aggregate({ where: { tenantId: input.tenantId, fromTankId: input.tankId, status: "CANCELLED", cancelledAt: window }, _sum: { litresSent: true } }),
    db.stockTransfer.aggregate({ where: { tenantId: input.tenantId, toTankId: input.tankId, status: "RECEIVED", receivedAt: window }, _sum: { litresReceived: true } }),
  ]);
  return r2(n(received._sum.litresReceived) + n(returned._sum.litresSent) - n(out._sum.litresSent));
}
