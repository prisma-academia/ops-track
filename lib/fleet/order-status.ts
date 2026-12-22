import type { OrderStatus, TransportStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { getTenantPolicy } from "@/lib/tenant/policy";

/**
 * FLT-001 (L7): an order's status is derived from its trips and payments,
 * not clicked. People only decide three things: confirm (price and quantity
 * locked), cancel (before any trip) and reject. Using the existing statuses:
 *
 *   DRAFT / PENDING  not confirmed yet
 *   CONFIRMED        confirmed, nothing loaded yet
 *   ASSIGNED         "Lifting": trips loading, litres still to lift
 *   IN_TRANSIT       everything lifted, some trips still on the road
 *   DELIVERED        every trip finished (delivered, returned or lost)
 *   COMPLETED        delivered and the supplier is fully paid ("Settled")
 *   CANCELLED / REJECTED  decided by a person; final
 */
export { ORDER_STATUS_LABEL } from "./order-status-labels";
import { ORDER_STATUS_LABEL } from "./order-status-labels";

export type OrderFacts = {
  status: OrderStatus;
  litersOrdered: number;
  trips: { status: TransportStatus; litersCarried: number }[];
  paymentStatus: string;
  /** Litres within which the order counts as fully lifted. */
  toleranceLitres: number;
};

export function deriveOrderStatus(o: OrderFacts): OrderStatus {
  if (o.status === "CANCELLED" || o.status === "REJECTED") return o.status;
  const live = o.trips.filter((t) => t.status !== "CANCELLED");
  if (!live.length) return o.status === "DRAFT" || o.status === "PENDING" ? o.status : "CONFIRMED";
  const lifted = live.reduce((s, t) => s + t.litersCarried, 0);
  if (lifted < o.litersOrdered - o.toleranceLitres) return "ASSIGNED";
  if (live.some((t) => t.status === "IN_TRANSIT")) return "IN_TRANSIT";
  return o.paymentStatus === "CLEARED" ? "COMPLETED" : "DELIVERED";
}

type Db = Pick<typeof prisma, "order" | "transport">;

async function toleranceFor(tenantId: string, product: string, ordered: number) {
  const policy = await getTenantPolicy(tenantId);
  const pct = policy.tolerances.transitLossPct[product as keyof typeof policy.tolerances.transitLossPct] ?? 0;
  return (ordered * pct) / 100;
}

/** Recompute and store an order's status; returns it. Safe to call after any trip or payment change. */
export async function syncOrderStatus(orderId: string | null | undefined, db: Db = prisma) {
  if (!orderId) return null;
  const order = await db.order.findUnique({ where: { id: orderId }, select: { id: true, tenantId: true, status: true, productType: true, litersOrdered: true, paymentStatus: true, transports: { select: { status: true, litersCarried: true } } } });
  if (!order) return null;
  const ordered = Number(order.litersOrdered);
  const next = deriveOrderStatus({
    status: order.status,
    litersOrdered: ordered,
    trips: order.transports.map((t) => ({ status: t.status, litersCarried: Number(t.litersCarried) })),
    paymentStatus: order.paymentStatus,
    toleranceLitres: await toleranceFor(order.tenantId, order.productType, ordered),
  });
  if (next !== order.status) await db.order.update({ where: { id: order.id }, data: { status: next } });
  return next;
}

/** Which manual status changes are allowed, and whether price/quantity may still change. */
export const MANUAL_ORDER_STATUSES = ["PENDING", "CONFIRMED", "CANCELLED", "REJECTED"] as const;

export function assertManualOrderChange(o: { status: OrderStatus; liveTrips: number; paid: number }, change: { status?: OrderStatus; touchesTerms: boolean }) {
  if (change.status && change.status !== o.status) {
    const to = change.status;
    if (!(MANUAL_ORDER_STATUSES as readonly string[]).includes(to)) {
      throw new DomainError(409, "status_derived", `"${ORDER_STATUS_LABEL[to]}" follows from the trips and payments; it can't be set by hand.`);
    }
    if (o.status === "CANCELLED" || o.status === "REJECTED") throw new DomainError(409, "invalid_transition", `This order is ${o.status.toLowerCase()}.`);
    if ((to === "CANCELLED" || to === "REJECTED" || to === "PENDING") && o.liveTrips > 0) {
      throw new DomainError(409, "order_has_trips", "This order already has trips. Cancel those trips first.");
    }
    if (to === "REJECTED" && o.status !== "PENDING" && o.status !== "DRAFT") throw new DomainError(409, "invalid_transition", "Only an order awaiting confirmation can be rejected.");
  }
  if (change.touchesTerms && (o.liveTrips > 0 || o.paid > 0)) {
    throw new DomainError(409, "order_locked", "Quantity, product and price are locked once trips or payments exist.");
  }
}
