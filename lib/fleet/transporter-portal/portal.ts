import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { audit } from "@/lib/auth/audit";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { recordTransition } from "@/lib/state/machine";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { notifyInApp } from "@/lib/notifications/in-app";
import { logger } from "@/lib/logger";
import { notifyOfferMembers } from "@/lib/fleet/transporter-portal/offer-alerts";
import { assertDispatchable, businessToday, docStatus, daysLeft, DOC_LABEL, BLOCKING, type DocStatus } from "@/lib/fleet/compliance";
import { assertAssignable } from "@/lib/fleet/dispatch";
import { assertOrderLinkCapacity, asOrderLookupClient } from "@/lib/fleet/transport-order";
import { findLane, resolveLocation } from "@/lib/fleet/master-data";
import { syncOrderStatus } from "@/lib/fleet/order-status";
import { settlementMachine, transporterBalance, transporterStatement } from "@/lib/fleet/settlement";
import type { SettlementLine } from "@/lib/fleet/settlement-formula";
import type { TransporterActor } from "@/lib/auth/transporter-actor";
import { disputesBySettlement, raiseApprovedDispute, tellDisputeStaff } from "@/lib/fleet/settlement-disputes";

/**
 * FLT-012 (US-10.3, `13` F3): what a transporter sees and does in its portal.
 * Every read is filtered by the signed-in login's transporter, so a login
 * never sees another transporter's trucks, trips, money or offers. Order
 * prices, margins and customer details stay out: the transporter sees the
 * haulage side only (litres, destination, rate, its fee and deductions).
 */

type Meta = { ip: string | null; userAgent: string | null };

const num = (v: unknown) => Number(v ?? 0);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** Staff who should hear about an answer to an offer or a dispute (owners + the given fleet permission). */
async function staffWith(tenantId: string, permission: string) {
  const users = await prisma.tenantUser.findMany({
    where: { tenantId, status: "ACTIVE", OR: [{ isOwner: true }, { fleetPermissions: { has: permission } }] },
    select: { id: true },
  });
  return users.map((u) => u.id);
}

async function tellStaff(tenantId: string, permission: string, title: string, body: string) {
  try {
    const userIds = await staffWith(tenantId, permission);
    if (userIds.length) await notifyInApp({ tenantId, module: "FLEET", title, body, userIds });
  } catch (err) {
    logger.warn({ err, tenantId }, "transporter_portal_notice_failed");
  }
}

async function transporterName(actor: TransporterActor) {
  const t = await prisma.transporter.findFirst({ where: { id: actor.transporterId, tenantId: actor.tenantId }, select: { name: true } });
  return t?.name ?? "A transporter";
}

/* --------------------------------- overview -------------------------------- */

export async function portalOverview(actor: TransporterActor, now = new Date()) {
  const where = { tenantId: actor.tenantId, transporterId: actor.transporterId };
  const [transporter, offers, onTheRoad, finished, awaiting, disputed, balance] = await Promise.all([
    prisma.transporter.findFirst({ where: { id: actor.transporterId, tenantId: actor.tenantId }, select: { id: true, name: true, phone: true, email: true } }),
    prisma.transportInvitation.count({ where: { ...where, status: "PENDING", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } }),
    prisma.transport.count({ where: { ...where, status: "IN_TRANSIT" } }),
    prisma.transport.count({ where: { ...where, status: { in: ["COMPLETED", "LOSS"] }, completedAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } } }),
    prisma.tripSettlement.count({ where: { ...where, status: "COMPUTED" } }),
    prisma.tripSettlement.count({ where: { ...where, status: "DISPUTED" } }),
    transporterBalance(actor.tenantId, actor.transporterId, now),
  ]);
  if (!transporter) throw new DomainError(404, "not_found", "Transporter not found.");
  const fleet = await portalFleet(actor);
  return {
    transporter,
    pendingOffers: offers,
    tripsOnTheRoad: onTheRoad,
    tripsFinished30Days: finished,
    settlementsAwaitingApproval: awaiting,
    settlementsDisputed: disputed,
    balance,
    trucksBlocked: fleet.trucks.filter((t) => t.blocked).length,
    driversBlocked: fleet.drivers.filter((d) => d.blocked).length,
  };
}

/* ------------------------------ trucks & drivers ---------------------------- */

export type PortalDocument = { type: string; label: string; number: string | null; expiresAt: string; status: DocStatus; daysLeft: number; blocking: boolean };

/** The transporter's trucks and drivers, each with its latest document per type and whether it can be dispatched. */
export async function portalFleet(actor: TransporterActor, today = businessToday()) {
  const where = { tenantId: actor.tenantId, transporterId: actor.transporterId };
  const [trucks, drivers, busy] = await Promise.all([
    prisma.truck.findMany({
      where,
      orderBy: { name: "asc" },
      select: { id: true, name: true, plateNumber: true, truckType: true, capacityLiters: true, status: true, isActive: true, complianceDocuments: { orderBy: { expiresAt: "desc" }, select: { type: true, number: true, expiresAt: true } } },
    }),
    prisma.driver.findMany({
      where,
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      select: { id: true, firstName: true, lastName: true, phone: true, licenseExpiryDate: true, status: true, isActive: true, complianceDocuments: { orderBy: { expiresAt: "desc" }, select: { type: true, number: true, expiresAt: true } } },
    }),
    prisma.transport.findMany({ where: { ...where, status: "IN_TRANSIT" }, select: { truckId: true, driverId: true, destination: true } }),
  ]);
  const latest = (docs: Array<{ type: keyof typeof DOC_LABEL; number: string | null; expiresAt: Date }>): PortalDocument[] => {
    const seen = new Set<string>();
    const out: PortalDocument[] = [];
    for (const d of docs) {
      if (seen.has(d.type)) continue; // newest expiry first
      seen.add(d.type);
      out.push({ type: d.type, label: DOC_LABEL[d.type], number: d.number, expiresAt: d.expiresAt.toISOString(), status: docStatus(d.expiresAt, today), daysLeft: daysLeft(d.expiresAt, today), blocking: BLOCKING.has(d.type) });
    }
    return out;
  };
  const busyTruck = new Map(busy.filter((b) => b.truckId).map((b) => [b.truckId!, b.destination]));
  const busyDriver = new Map(busy.filter((b) => b.driverId).map((b) => [b.driverId!, b.destination]));
  return {
    trucks: trucks.map((t) => {
      const documents = latest(t.complianceDocuments);
      return {
        id: t.id,
        name: t.name,
        plateNumber: t.plateNumber,
        truckType: t.truckType,
        capacityLiters: num(t.capacityLiters),
        active: t.isActive && t.status === "ACTIVE",
        onTripTo: busyTruck.get(t.id) ?? null,
        documents,
        blocked: documents.some((d) => d.blocking && d.status === "expired"),
      };
    }),
    drivers: drivers.map((d) => {
      const documents = latest(d.complianceDocuments);
      // A licence expiry typed on the driver record counts until a licence document exists (FLT-007).
      const typedLicenceExpired = !documents.some((x) => x.type === "DRIVER_LICENCE") && !!d.licenseExpiryDate && d.licenseExpiryDate < today;
      return {
        id: d.id,
        name: `${d.firstName} ${d.lastName}`.trim(),
        phone: d.phone,
        active: d.isActive && d.status === "ACTIVE",
        onTripTo: busyDriver.get(d.id) ?? null,
        licenceExpiry: iso(d.licenseExpiryDate),
        documents,
        blocked: typedLicenceExpired || documents.some((x) => x.blocking && x.status === "expired"),
      };
    }),
  };
}

/* ----------------------------------- trips ---------------------------------- */

const TRIP_STATUSES = ["IN_TRANSIT", "COMPLETED", "LOSS", "CANCELLED"] as const;
export type PortalTripStatus = (typeof TRIP_STATUSES)[number];
export const PORTAL_PAGE_SIZE = 25;

export async function portalTrips(actor: TransporterActor, input: { status?: PortalTripStatus; page?: number }) {
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const where = { tenantId: actor.tenantId, transporterId: actor.transporterId, ...(input.status ? { status: input.status } : {}) };
  const [total, rows] = await Promise.all([
    prisma.transport.count({ where }),
    prisma.transport.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PORTAL_PAGE_SIZE,
      take: PORTAL_PAGE_SIZE,
      select: {
        id: true,
        destination: true,
        productType: true,
        status: true,
        litersCarried: true,
        litersDelivered: true,
        ratePerLiter: true,
        createdAt: true,
        loadedAt: true,
        departedAt: true,
        arrivedAt: true,
        completedAt: true,
        cancelledAt: true,
        order: { select: { productType: true } },
        truck: { select: { name: true, plateNumber: true } },
        driver: { select: { firstName: true, lastName: true } },
        settlement: { select: { id: true, status: true, feeNet: true } },
        _count: { select: { deliveries: true } },
      },
    }),
  ]);
  return {
    page,
    pageSize: PORTAL_PAGE_SIZE,
    total,
    trips: rows.map((t) => ({
      id: t.id,
      destination: t.destination,
      product: t.productType ?? t.order?.productType ?? null,
      status: t.status,
      litersCarried: num(t.litersCarried),
      litersDelivered: t.litersDelivered == null ? null : num(t.litersDelivered),
      ratePerLiter: num(t.ratePerLiter),
      truck: t.truck ? t.truck.plateNumber || t.truck.name : null,
      driver: t.driver ? `${t.driver.firstName} ${t.driver.lastName}`.trim() : null,
      drops: t._count.deliveries,
      dispatchedAt: t.createdAt.toISOString(),
      loadedAt: iso(t.loadedAt),
      departedAt: iso(t.departedAt),
      arrivedAt: iso(t.arrivedAt),
      finishedAt: iso(t.completedAt ?? t.cancelledAt),
      settlement: t.settlement ? { id: t.settlement.id, status: t.settlement.status, net: num(t.settlement.feeNet) } : null,
    })),
  };
}

export function parseTripStatus(v: string | undefined | null): PortalTripStatus | undefined {
  return (TRIP_STATUSES as readonly string[]).includes(v ?? "") ? (v as PortalTripStatus) : undefined;
}

const DROP_KIND: Record<string, string> = { STATION_RECEIPT: "Station", CUSTOMER_DROP: "Customer site", EX_DEPOT_PICKUP: "Depot pickup" };

/**
 * FLT-012 follow-up: one of the transporter's trips: timeline (milestones and
 * the driver's check-ins), drops with their litres, proofs of delivery,
 * incidents and the settlement. Who the drops went to and at what price stay
 * out: the transporter sees the haulage side only.
 */
export async function portalTrip(actor: TransporterActor, tripId: string) {
  const t = await prisma.transport.findFirst({
    where: { id: tripId, tenantId: actor.tenantId, transporterId: actor.transporterId },
    select: {
      id: true,
      destination: true,
      productType: true,
      status: true,
      litersCarried: true,
      litersDelivered: true,
      litersLost: true,
      ratePerLiter: true,
      createdAt: true,
      loadedAt: true,
      departedAt: true,
      arrivedAt: true,
      completedAt: true,
      cancelledAt: true,
      order: { select: { productType: true, sourceDepot: true } },
      originLocation: { select: { name: true } },
      destinationLocation: { select: { name: true } },
      truck: { select: { name: true, plateNumber: true } },
      driver: { select: { firstName: true, lastName: true, phone: true } },
      settlement: { select: { id: true, status: true, feeGross: true, deductionsTotal: true, feeNet: true, approvedAt: true } },
      deliveries: { orderBy: { createdAt: "asc" }, select: { id: true, deliveryType: true, litersDespatched: true, litersReceived: true, litersReturned: true, createdAt: true } },
      driverCheckIns: { orderBy: { at: "asc" }, select: { id: true, stage: true, at: true, receivedAt: true, latitude: true, longitude: true, source: true, details: true } },
      proofsOfDelivery: { orderBy: { at: "asc" }, select: { id: true, deliveryId: true, receiverName: true, litresReceived: true, signature: true, note: true, at: true } },
      incidents: { orderBy: { occurredAt: "asc" }, select: { id: true, type: true, status: true, occurredAt: true, location: true, description: true, litresLost: true, resolvedAt: true } },
    },
  });
  if (!t) throw new DomainError(404, "not_found", "Trip not found.");
  const dropNo = new Map(t.deliveries.map((d, i) => [d.id, i + 1]));
  const timeline = [
    { key: "dispatched", label: "Dispatched", at: iso(t.createdAt) },
    { key: "loaded", label: "Loaded", at: iso(t.loadedAt) },
    { key: "departed", label: "Departed", at: iso(t.departedAt) },
    { key: "arrived", label: "Arrived", at: iso(t.arrivedAt) },
    t.cancelledAt ? { key: "cancelled", label: "Cancelled", at: iso(t.cancelledAt) } : { key: "completed", label: t.status === "LOSS" ? "Closed as loss" : "Completed", at: iso(t.completedAt) },
  ];
  return {
    id: t.id,
    status: t.status,
    product: t.productType ?? t.order?.productType ?? null,
    origin: t.originLocation?.name ?? t.order?.sourceDepot ?? null,
    destination: t.destinationLocation?.name ?? t.destination,
    truck: t.truck ? t.truck.plateNumber || t.truck.name : null,
    driver: t.driver ? { name: `${t.driver.firstName} ${t.driver.lastName}`.trim(), phone: t.driver.phone } : null,
    litersCarried: num(t.litersCarried),
    litersDelivered: t.litersDelivered == null ? null : num(t.litersDelivered),
    litersLost: num(t.litersLost),
    ratePerLiter: num(t.ratePerLiter),
    timeline,
    checkIns: t.driverCheckIns.map((c) => {
      const d = (c.details ?? {}) as { loadingTicket?: string; seals?: string[]; note?: string };
      return {
        id: c.id,
        stage: c.stage,
        at: c.at.toISOString(),
        sentLater: c.receivedAt.getTime() - c.at.getTime() > 10 * 60_000,
        source: c.source,
        location: c.latitude != null && c.longitude != null ? { lat: Number(c.latitude), lng: Number(c.longitude) } : null,
        loadingTicket: typeof d.loadingTicket === "string" ? d.loadingTicket : null,
        seals: Array.isArray(d.seals) ? d.seals.filter((s): s is string => typeof s === "string") : [],
        note: typeof d.note === "string" ? d.note : null,
      };
    }),
    drops: t.deliveries.map((d, i) => ({
      no: i + 1,
      kind: DROP_KIND[d.deliveryType] ?? d.deliveryType,
      litersDespatched: num(d.litersDespatched),
      litersReceived: d.litersReceived == null ? null : num(d.litersReceived),
      litersReturned: num(d.litersReturned),
      at: d.createdAt.toISOString(),
    })),
    proofs: t.proofsOfDelivery.map((p) => ({
      id: p.id,
      dropNo: p.deliveryId ? dropNo.get(p.deliveryId) ?? null : null,
      receiverName: p.receiverName,
      litresReceived: p.litresReceived == null ? null : num(p.litresReceived),
      // Only an image data URL is passed on (the API caps its size when it is taken).
      signature: p.signature && p.signature.startsWith("data:image/") ? p.signature : null,
      note: p.note,
      at: p.at.toISOString(),
    })),
    incidents: t.incidents.map((x) => ({ id: x.id, type: x.type, status: x.status, occurredAt: x.occurredAt.toISOString(), location: x.location, description: x.description, litresLost: num(x.litresLost), resolvedAt: iso(x.resolvedAt) })),
    settlement: t.settlement ? { id: t.settlement.id, status: t.settlement.status, gross: num(t.settlement.feeGross), deductions: num(t.settlement.deductionsTotal), net: num(t.settlement.feeNet), approvedAt: iso(t.settlement.approvedAt) } : null,
  };
}
export type PortalTrip = Awaited<ReturnType<typeof portalTrip>>;

/* -------------------------------- settlements ------------------------------- */

export async function portalSettlements(actor: TransporterActor, input: { page?: number }) {
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const where = { tenantId: actor.tenantId, transporterId: actor.transporterId };
  const [total, rows] = await Promise.all([
    prisma.tripSettlement.count({ where }),
    prisma.tripSettlement.findMany({
      where,
      orderBy: [{ computedAt: "desc" }],
      skip: (page - 1) * PORTAL_PAGE_SIZE,
      take: PORTAL_PAGE_SIZE,
      select: {
        id: true,
        status: true,
        feeGross: true,
        deductionsTotal: true,
        feeNet: true,
        lines: true,
        computedAt: true,
        approvedAt: true,
        disputeReason: true,
        disputedAt: true,
        disputedByMemberId: true,
        transport: { select: { id: true, destination: true, litersCarried: true, completedAt: true, truck: { select: { name: true, plateNumber: true } } } },
      },
    }),
  ]);
  // Q20: disputes raised after approval, and whether one is still open.
  const disputes = await disputesBySettlement(rows.filter((s) => s.status === "APPROVED").map((s) => s.id));
  return {
    page,
    pageSize: PORTAL_PAGE_SIZE,
    total,
    settlements: rows.map((s) => {
      const after = disputes.get(s.id) ?? [];
      const openAfter = after.some((d) => d.status === "OPEN");
      const lines = (s.lines ?? {}) as { gross?: SettlementLine[]; deductions?: SettlementLine[] };
      return {
        id: s.id,
        status: s.status,
        gross: num(s.feeGross),
        deductions: num(s.deductionsTotal),
        net: num(s.feeNet),
        grossLines: lines.gross ?? [],
        deductionLines: lines.deductions ?? [],
        computedAt: s.computedAt.toISOString(),
        approvedAt: iso(s.approvedAt),
        disputeReason: s.disputeReason,
        disputedAt: iso(s.disputedAt),
        disputedByYou: !!s.disputedByMemberId,
        trip: { id: s.transport.id, destination: s.transport.destination, litersCarried: num(s.transport.litersCarried), finishedAt: iso(s.transport.completedAt), truck: s.transport.truck ? s.transport.truck.plateNumber || s.transport.truck.name : null },
        canDispute: settlementMachine.can(s.status, "dispute") || (s.status === "APPROVED" && !openAfter),
        /** Q20: disputes on the approved settlement; an accepted one is an adjustment on the next statement. */
        disputes: after,
      };
    }),
  };
}

/**
 * Dispute a settlement while it waits for approval (FLT-005 machine:
 * COMPUTED → DISPUTED). Staff see the reason on the trip and recompute.
 * Q20: an approved settlement stays final; a dispute on it is recorded
 * separately and, if staff accept it, becomes an adjustment on the next
 * statement (lib/fleet/settlement-disputes.ts).
 */
export async function disputeSettlement(actor: TransporterActor, settlementId: string, reason: string, meta: Meta, now = new Date()) {
  const s = await prisma.tripSettlement.findFirst({ where: { id: settlementId, tenantId: actor.tenantId, transporterId: actor.transporterId }, select: { id: true, status: true, transportId: true, feeNet: true } });
  if (!s) throw new DomainError(404, "not_found", "Settlement not found.");
  if (s.status === "APPROVED") return disputeApproved(actor, s, reason, meta, now);
  const to = settlementMachine.next(s.status, "dispute");
  const text = reason.trim();
  const row = await prisma.$transaction(async (tx) => {
    const updated = await tx.tripSettlement.update({ where: { id: s.id }, data: { status: "DISPUTED", disputeReason: text, disputedAt: now, disputedByMemberId: actor.userId }, select: { id: true, status: true, disputeReason: true, disputedAt: true } });
    await recordTransition(tx, { tenantId: actor.tenantId, aggregateType: "TripSettlement", aggregateId: s.id, action: "dispute", fromState: s.status, toState: to, actorId: actor.userId, reason: text });
    return updated;
  });
  await audit({ module: "FLEET", actorType: "TRANSPORTER", actorId: actor.userId, action: "settlement.dispute", tenantId: actor.tenantId, targetType: "TripSettlement", targetId: s.id, before: { status: s.status }, after: { status: "DISPUTED", reason: text, transporterId: actor.transporterId }, ip: meta.ip, userAgent: meta.userAgent });
  const name = await transporterName(actor);
  await tellStaff(actor.tenantId, PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, `${name} disputed a trip settlement`, `Reason: ${text}\nOpen the trip (${s.transportId}) to check the deductions and prepare the settlement again.`);
  return { settlement: { ...row, disputedAt: iso(row.disputedAt) } };
}

async function disputeApproved(actor: TransporterActor, s: { id: string; transportId: string }, reason: string, meta: Meta, now: Date) {
  const { dispute } = await raiseApprovedDispute({ tenantId: actor.tenantId, settlementId: s.id, reason, transporterId: actor.transporterId, memberId: actor.userId }, now);
  await audit({ module: "FLEET", actorType: "TRANSPORTER", actorId: actor.userId, action: "settlement_dispute.raise", tenantId: actor.tenantId, targetType: "SettlementDispute", targetId: dispute.id, after: { settlementId: s.id, reason: dispute.reason, transporterId: actor.transporterId }, ip: meta.ip, userAgent: meta.userAgent });
  const name = await transporterName(actor);
  await tellDisputeStaff(actor.tenantId, `${name} disputed an approved settlement`, `Reason: ${dispute.reason}\nOpen the trip (${s.transportId}) to accept it as an adjustment on the next statement, or reject it.`);
  return { settlement: { id: s.id, status: "APPROVED" as const, disputeReason: dispute.reason, disputedAt: dispute.raisedAt }, dispute };
}

/* --------------------------------- statement -------------------------------- */

export function monthRange(month?: string | null) {
  const m = month && /^\d{4}-\d{2}$/.test(month) ? month : new Date().toISOString().slice(0, 7);
  const [y, mo] = m.split("-").map(Number);
  return { month: m, from: new Date(Date.UTC(y, mo - 1, 1)), to: new Date(Date.UTC(y, mo, 1)), prev: new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7), next: new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7) };
}

/** US-10.2 through the portal: the same statement staff see, for the signed-in transporter only. */
export async function portalStatement(actor: TransporterActor, month?: string | null) {
  const r = monthRange(month);
  const [statement, now] = await Promise.all([transporterStatement(actor.tenantId, actor.transporterId, r.from, r.to), transporterBalance(actor.tenantId, actor.transporterId)]);
  return { month: r.month, prev: r.prev, next: r.next, statement, balanceToday: now.balance };
}

/* ---------------------------------- offers ---------------------------------- */

const OFFER_SELECT = {
  id: true,
  status: true,
  destination: true,
  litersRequested: true,
  ratePerLiter: true,
  message: true,
  createdAt: true,
  expiresAt: true,
  respondedAt: true,
  rejectionReason: true,
  transportId: true,
  truckId: true,
  driverId: true,
  truck: { select: { name: true, plateNumber: true } },
  driver: { select: { firstName: true, lastName: true } },
  order: { select: { productType: true, sourceDepot: true } },
} as const;

/** Pending offers (an offer past its expiry is marked expired here) and the last 30 days of answered ones. */
export async function portalOffers(actor: TransporterActor, now = new Date()) {
  const where = { tenantId: actor.tenantId, transporterId: actor.transporterId };
  await prisma.transportInvitation.updateMany({ where: { ...where, status: "PENDING", expiresAt: { lte: now } }, data: { status: "EXPIRED" } });
  const [pending, answered] = await Promise.all([
    prisma.transportInvitation.findMany({ where: { ...where, status: "PENDING" }, orderBy: { createdAt: "asc" }, select: OFFER_SELECT }),
    prisma.transportInvitation.findMany({ where: { ...where, status: { not: "PENDING" }, createdAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } }, orderBy: { createdAt: "desc" }, take: 50, select: OFFER_SELECT }),
  ]);
  const shape = (o: (typeof pending)[number]) => ({
    id: o.id,
    status: o.status,
    destination: o.destination,
    depot: o.order.sourceDepot,
    product: o.order.productType,
    litersRequested: num(o.litersRequested),
    ratePerLiter: o.ratePerLiter == null ? null : num(o.ratePerLiter),
    message: o.message,
    offeredAt: o.createdAt.toISOString(),
    expiresAt: iso(o.expiresAt),
    respondedAt: iso(o.respondedAt),
    declineReason: o.rejectionReason,
    tripId: o.transportId,
    truck: o.truck ? { id: o.truckId!, label: o.truck.plateNumber || o.truck.name } : null,
    driver: o.driver ? { id: o.driverId!, label: `${o.driver.firstName} ${o.driver.lastName}`.trim() } : null,
  });
  return { pending: pending.map(shape), answered: answered.map(shape) };
}

async function pendingOffer(actor: TransporterActor, offerId: string, now: Date) {
  const offer = await prisma.transportInvitation.findFirst({
    where: { id: offerId, tenantId: actor.tenantId, transporterId: actor.transporterId },
    select: { id: true, status: true, orderId: true, destination: true, litersRequested: true, ratePerLiter: true, expiresAt: true, truckId: true, driverId: true },
  });
  if (!offer) throw new DomainError(404, "not_found", "Offer not found.");
  if (offer.status === "PENDING" && offer.expiresAt && offer.expiresAt <= now) {
    await prisma.transportInvitation.updateMany({ where: { id: offer.id, status: "PENDING" }, data: { status: "EXPIRED" } });
    throw new DomainError(409, "offer_expired", "This offer has expired. Ask the dispatch team to send it again.");
  }
  if (offer.status !== "PENDING") throw new DomainError(409, "offer_not_pending", `This offer was already ${offer.status.toLowerCase()}.`);
  return offer;
}

/**
 * Accept an offer: the transporter names the truck and driver (its own;
 * the ones on the offer when staff picked them) and the trip is created
 * through the same dispatch checks staff go through: order still open with
 * litres left (FLT-001), documents valid (FLT-007), truck capacity and one
 * trip at a time (FLT-003). The trip keeps the fleet settings in force
 * (FLT-002) and starts "dispatched"; the driver link records loading and
 * departure.
 */
export async function acceptOffer(actor: TransporterActor, offerId: string, input: { truckId?: string | null; driverId?: string | null }, meta: Meta, now = new Date()) {
  const offer = await pendingOffer(actor, offerId, now);
  const truckId = input.truckId || offer.truckId;
  const driverId = input.driverId || offer.driverId;
  if (!truckId || !driverId) throw new DomainError(400, "offer_truck_required", "Choose the truck and the driver for this trip.");
  const [truck, driver] = await Promise.all([
    prisma.truck.findFirst({ where: { id: truckId, tenantId: actor.tenantId, transporterId: actor.transporterId }, select: { id: true, isActive: true, status: true } }),
    prisma.driver.findFirst({ where: { id: driverId, tenantId: actor.tenantId, transporterId: actor.transporterId }, select: { id: true, isActive: true, status: true } }),
  ]);
  if (!truck || !truck.isActive || truck.status !== "ACTIVE") throw new DomainError(404, "not_found", "That truck isn't one of your active trucks.");
  if (!driver || !driver.isActive || driver.status !== "ACTIVE") throw new DomainError(404, "not_found", "That driver isn't one of your active drivers.");

  const tenantRow = await prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { settingsJson: true } });
  const fleetSettingsSnapshot = parseTenantSettings(tenantRow?.settingsJson).fleet as object;
  const liters = num(offer.litersRequested);
  const assignment = { truckId, driverId, litersCarried: liters };

  const trip = await prisma.$transaction(
    async (tx) => {
      // Only one answer wins: the offer must still be pending when we claim it.
      const claimed = await tx.transportInvitation.updateMany({ where: { id: offer.id, status: "PENDING" }, data: { status: "ACCEPTED", respondedAt: now, respondedByMemberId: actor.userId, truckId, driverId } });
      if (claimed.count !== 1) throw new DomainError(409, "offer_not_pending", "This offer was answered a moment ago.");
      await assertOrderLinkCapacity(asOrderLookupClient(tx), actor.tenantId, offer.orderId, liters);
      await assertDispatchable(tx, actor.tenantId, [assignment]);
      await assertAssignable(tx, actor.tenantId, [assignment]);
      const order = await tx.order.findFirst({ where: { id: offer.orderId, tenantId: actor.tenantId }, select: { sourceDepot: true, productType: true } });
      const origin = order?.sourceDepot ? await resolveLocation(tx as never, { tenantId: actor.tenantId, name: order.sourceDepot, kind: "DEPOT" }) : null;
      const destination = await resolveLocation(tx as never, { tenantId: actor.tenantId, name: offer.destination });
      const lane = await findLane(tx as never, actor.tenantId, origin?.id ?? null, destination.id);
      const t = await tx.transport.create({
        data: {
          tenantId: actor.tenantId,
          orderId: offer.orderId,
          transporterId: actor.transporterId,
          truckId,
          driverId,
          destination: offer.destination,
          originLocationId: origin?.id ?? null,
          destinationLocationId: destination.id,
          laneId: lane?.id ?? null,
          productType: order?.productType ?? null,
          litersCarried: liters,
          ratePerLiter: num(offer.ratePerLiter),
          fleetSettingsSnapshot,
          status: "IN_TRANSIT",
        },
        select: { id: true, destination: true, litersCarried: true },
      });
      await tx.transportInvitation.update({ where: { id: offer.id }, data: { transportId: t.id } });
      return t;
    },
    { maxWait: 5000, timeout: 20000 },
  );

  // Audit after commit (audit() writes through its own connection).
  await audit({ module: "FLEET", actorType: "TRANSPORTER", actorId: actor.userId, action: "invitation.accept", tenantId: actor.tenantId, targetType: "TransportInvitation", targetId: offer.id, before: { status: "PENDING" }, after: { status: "ACCEPTED", transportId: trip.id, truckId, driverId, via: "transporter_portal" }, ip: meta.ip, userAgent: meta.userAgent });
  await audit({ module: "FLEET", actorType: "TRANSPORTER", actorId: actor.userId, action: "transport.create", tenantId: actor.tenantId, targetType: "Transport", targetId: trip.id, after: { destination: trip.destination, litersCarried: num(trip.litersCarried), invitationId: offer.id }, ip: meta.ip, userAgent: meta.userAgent });
  await syncOrderStatus(offer.orderId);
  const name = await transporterName(actor);
  await tellStaff(actor.tenantId, PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, `${name} accepted a trip offer`, `${liters.toLocaleString("en-NG")} L to ${offer.destination}. The trip is on the dispatch board.`);
  return { tripId: trip.id };
}

export async function declineOffer(actor: TransporterActor, offerId: string, reason: string | null | undefined, meta: Meta, now = new Date()) {
  const offer = await pendingOffer(actor, offerId, now);
  const text = reason?.trim() || null;
  const claimed = await prisma.transportInvitation.updateMany({ where: { id: offer.id, status: "PENDING" }, data: { status: "REJECTED", respondedAt: now, respondedByMemberId: actor.userId, rejectionReason: text } });
  if (claimed.count !== 1) throw new DomainError(409, "offer_not_pending", "This offer was answered a moment ago.");
  await audit({ module: "FLEET", actorType: "TRANSPORTER", actorId: actor.userId, action: "invitation.decline", tenantId: actor.tenantId, targetType: "TransportInvitation", targetId: offer.id, before: { status: "PENDING" }, after: { status: "REJECTED", reason: text, via: "transporter_portal" }, ip: meta.ip, userAgent: meta.userAgent });
  const name = await transporterName(actor);
  await tellStaff(actor.tenantId, PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, `${name} declined a trip offer`, `${num(offer.litersRequested).toLocaleString("en-NG")} L to ${offer.destination}.${text ? `\nReason: ${text}` : ""}\nOffer it to another transporter from the order.`);
  return { declined: true };
}

/**
 * A new offer: the transporter's ADMIN and OPERATIONS logins get an e-mail
 * (and a WhatsApp message when they have a phone number and WhatsApp is set
 * up) with a link to the offers page. Best effort: the offer is already saved.
 */
export async function announceOffer(tenantId: string, offerId: string) {
  await notifyOfferMembers(tenantId, offerId, "new");
}
