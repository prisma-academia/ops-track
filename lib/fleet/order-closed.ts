import type { OrderStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { periodOf } from "@/lib/finance/periods";
import { getTenantPolicy } from "@/lib/tenant/policy";

/**
 * FLT-001 follow-up (`06` L7, decision FLT-001-x): "Closed" is derived, not
 * stored. An order is Closed when it is Settled (COMPLETED: delivered and the
 * supplier fully paid) and its last activity (the order itself, any of its
 * trips, any payment against it) falls in an accounting month that is CLOSED.
 * No enum change. A Closed order refuses new payments, payment deletion,
 * edits and trip changes with 409 `order_closed`; reopening the month (owner,
 * with a reason, FIN-005) opens it again.
 */

export type OrderClosedFacts = {
  status: OrderStatus;
  /** Latest of: order updated, trips created/updated, payments created. */
  lastActivityAt: Date | null;
  /** Status of the accounting month the last activity falls in (null: no row = OPEN). */
  periodStatus: string | null;
};

/** Pure: is the order Closed? */
export function isOrderClosed(f: OrderClosedFacts) {
  return f.status === "COMPLETED" && !!f.lastActivityAt && f.periodStatus === "CLOSED";
}

/** Pure: the label to show, with Closed on top of the stored status. */
export const displayOrderStatus = (status: OrderStatus, closed: boolean): OrderStatus | "CLOSED" => (closed ? "CLOSED" : status);

type Db = Pick<typeof prisma, "order" | "transport" | "transaction" | "accountingPeriod">;

const latest = (...ds: (Date | null | undefined)[]) => ds.reduce<Date | null>((m, d) => (d && (!m || d > m) ? d : m), null);

/** Whether an order is Closed now, and the month that closes it. */
export async function orderClosedState(tenantId: string, orderId: string, db: Db = prisma): Promise<{ closed: boolean; period: string | null; lastActivityAt: Date | null }> {
  const order = await db.order.findFirst({ where: { id: orderId, tenantId }, select: { status: true, updatedAt: true } });
  // Only Settled orders can be Closed: skip the other lookups for everything else.
  if (!order || order.status !== "COMPLETED") return { closed: false, period: null, lastActivityAt: null };
  const [trips, pays] = await Promise.all([
    db.transport.aggregate({ where: { tenantId, orderId }, _max: { updatedAt: true } }),
    db.transaction.aggregate({ where: { tenantId, orderId }, _max: { createdAt: true } }),
  ]);
  const lastActivityAt = latest(order.updatedAt, trips._max.updatedAt, pays._max.createdAt);
  if (!lastActivityAt) return { closed: false, period: null, lastActivityAt: null };
  const policy = await getTenantPolicy(tenantId);
  const period = periodOf(lastActivityAt, policy.timezone);
  const row = await db.accountingPeriod.findUnique({ where: { tenantId_period: { tenantId, period } }, select: { status: true } });
  const closed = isOrderClosed({ status: order.status, lastActivityAt, periodStatus: row?.status ?? null });
  return { closed, period: closed ? period : null, lastActivityAt };
}

/** 409 `order_closed` when the order is Closed. No-op for a missing order id. */
export async function assertOrderNotClosed(tenantId: string, orderId: string | null | undefined, db: Db = prisma) {
  if (!orderId) return;
  const s = await orderClosedState(tenantId, orderId, db);
  if (s.closed) {
    throw new DomainError(409, "order_closed", `This order is closed: it is settled and ${s.period} is closed for accounting. Ask the owner to reopen ${s.period} to change it.`);
  }
}
