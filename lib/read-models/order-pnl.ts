import { createHash } from "node:crypto";
import { prisma } from "@/lib/db/client";
import type { Prisma } from "@/lib/generated/prisma/client";
import { calculateOrderPnlSummary, type OrderPnlOptions, type OrderPnlSummary } from "@/lib/fleet/order-pnl-summary";
import { loadOrderPnlOptionsForTenant } from "@/lib/fleet/pnl-context";

/**
 * DM-008: `order_pnl_snapshot`, one row per fleet order holding the summary
 * `calculateOrderPnlSummary` computes, so the fleet P&L report reads one row
 * per order instead of every trip, delivery, loss log and payment.
 *
 * Idempotent: a projection replaces the order's row. Kept current by the
 * `order-pnl-refresh` job (orders whose trips, deliveries, loss logs or
 * payments changed in the last half hour), a nightly rebuild of recent
 * orders, and on read: rows missing, or computed under other P&L settings,
 * are projected before the report reads them. Worker-safe: no next/* imports.
 */

/** What the P&L needs from an order (same shape the report used to load). */
export const ORDER_PNL_INCLUDE = {
  supplierRecord: { select: { supplierType: true } },
  transports: {
    include: {
      transporter: { select: { name: true } },
      truck: { select: { id: true, name: true, plateNumber: true } },
      lossLogs: true,
      deliveries: {
        include: {
          customer: { select: { name: true } },
          station: { select: { name: true } },
          transactions: { where: { type: "INFLOW" }, select: { type: true, amount: true } },
        },
      },
    },
  },
} satisfies Prisma.OrderInclude;

/** Fingerprint of the P&L settings: a snapshot computed under other settings is stale. */
export function optionsKey(options: OrderPnlOptions): string {
  return createHash("sha256").update(JSON.stringify({ a: options.useAttributionPnL ?? null, f: options.fleet ?? null })).digest("hex").slice(0, 16);
}

const toNumber = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Project a batch of one tenant's orders. Orders that no longer exist lose their row. */
export async function projectOrders(tenantId: string, orderIds: string[], options?: OrderPnlOptions) {
  if (!orderIds.length) return { orders: 0 };
  const opts = options ?? (await loadOrderPnlOptionsForTenant(tenantId));
  const key = optionsKey(opts);
  let done = 0;
  for (let i = 0; i < orderIds.length; i += 100) {
    const ids = orderIds.slice(i, i + 100);
    const orders = await prisma.order.findMany({ where: { tenantId, id: { in: ids } }, include: ORDER_PNL_INCLUDE });
    const found = new Set(orders.map((o) => o.id));
    const gone = ids.filter((id) => !found.has(id));
    if (gone.length) await prisma.orderPnlSnapshot.deleteMany({ where: { tenantId, orderId: { in: gone } } });
    for (const order of orders) {
      const { summary } = calculateOrderPnlSummary(order, opts);
      const data = {
        orderCreatedAt: order.createdAt,
        productType: String(order.productType),
        litresOrdered: toNumber(summary.litersOrdered),
        litresSold: toNumber(summary.totalAmountSoldQty),
        totalCost: toNumber(summary.totalCost).toFixed(2),
        revenue: toNumber(summary.amountSoldRev).toFixed(2),
        pnl: toNumber(summary.pnl).toFixed(2),
        debtRemaining: toNumber(summary.debtRemaining).toFixed(2),
        optionsKey: key,
        summary: JSON.parse(JSON.stringify(summary)) as Prisma.InputJsonValue,
        computedAt: new Date(),
      };
      await prisma.orderPnlSnapshot.upsert({ where: { orderId: order.id }, create: { tenantId, orderId: order.id, ...data }, update: data });
      done += 1;
    }
  }
  return { orders: done };
}

/** Orders (per tenant) whose P&L inputs changed since `since`. */
export async function changedOrders(since: Date, tenantId?: string): Promise<Map<string, Set<string>>> {
  const t = tenantId ? { tenantId } : {};
  const [orders, trips, deliveries, losses, txns] = await Promise.all([
    prisma.order.findMany({ where: { ...t, updatedAt: { gte: since } }, select: { id: true, tenantId: true } }),
    prisma.transport.findMany({ where: { ...t, updatedAt: { gte: since }, orderId: { not: null } }, select: { orderId: true, tenantId: true } }),
    prisma.delivery.findMany({ where: { ...t, updatedAt: { gte: since }, transport: { orderId: { not: null } } }, select: { tenantId: true, transport: { select: { orderId: true } } } }),
    prisma.transportLossLog.findMany({ where: { ...t, createdAt: { gte: since }, transport: { orderId: { not: null } } }, select: { tenantId: true, transport: { select: { orderId: true } } } }),
    prisma.transaction.findMany({
      where: { ...t, createdAt: { gte: since }, OR: [{ orderId: { not: null } }, { transport: { orderId: { not: null } } }, { delivery: { transport: { orderId: { not: null } } } }] },
      select: { tenantId: true, orderId: true, transport: { select: { orderId: true } }, delivery: { select: { transport: { select: { orderId: true } } } } },
    }),
  ]);
  const out = new Map<string, Set<string>>();
  const add = (tenant: string, id: string | null | undefined) => {
    if (!id) return;
    const s = out.get(tenant) ?? new Set<string>();
    s.add(id);
    out.set(tenant, s);
  };
  for (const o of orders) add(o.tenantId, o.id);
  for (const r of trips) add(r.tenantId, r.orderId);
  for (const d of deliveries) add(d.tenantId, d.transport?.orderId);
  for (const l of losses) add(l.tenantId, l.transport?.orderId);
  for (const x of txns) add(x.tenantId, x.orderId ?? x.transport?.orderId ?? x.delivery?.transport?.orderId);
  return out;
}

/** Worker job: re-project orders whose inputs changed in the last `minutes` (overlapping runs are harmless). */
export async function refreshOrderPnl(now = new Date(), minutes = 30) {
  const changed = await changedOrders(new Date(now.getTime() - minutes * 60_000));
  let orders = 0;
  for (const [tenantId, ids] of changed) orders += (await projectOrders(tenantId, [...ids])).orders;
  return { tenants: changed.size, orders };
}

/** Rebuild from source for a tenant (or all) and an optional order-date range. */
export async function rebuildOrderPnl(opts: { tenantId?: string; from?: string; to?: string } = {}) {
  const createdAt = {
    ...(opts.from ? { gte: new Date(`${opts.from}T00:00:00Z`) } : {}),
    ...(opts.to ? { lt: new Date(new Date(`${opts.to}T00:00:00Z`).getTime() + 86_400_000) } : {}),
  };
  const where = { ...(opts.tenantId ? { tenantId: opts.tenantId } : {}), ...(opts.from || opts.to ? { createdAt } : {}) };
  const orders = await prisma.order.findMany({ where, select: { id: true, tenantId: true } });
  const byTenant = new Map<string, string[]>();
  for (const o of orders) byTenant.set(o.tenantId, [...(byTenant.get(o.tenantId) ?? []), o.id]);
  // Deleted orders take their row with them (cascade), so only live orders need projecting.
  let done = 0;
  for (const [tenantId, ids] of byTenant) done += (await projectOrders(tenantId, ids)).orders;
  return { orders: done };
}

export type OrderPnlRow = OrderPnlSummary;

/**
 * The report's read path: snapshots of orders created in [start, end).
 * Orders with no snapshot yet, or one computed under other settings, are
 * projected first, so the report never shows a stale or missing order.
 */
export async function readOrderPnl(tenantId: string, range: { start: Date; endExclusive: Date }, cap: number) {
  const options = await loadOrderPnlOptionsForTenant(tenantId);
  const key = optionsKey(options);
  const where = { tenantId, createdAt: { gte: range.start, lt: range.endExclusive } };
  const missing = await prisma.order.findMany({
    where: { ...where, OR: [{ pnlSnapshot: { is: null } }, { pnlSnapshot: { optionsKey: { not: key } } }] },
    select: { id: true },
    orderBy: { createdAt: "desc" },
    take: cap + 1,
  });
  if (missing.length) await projectOrders(tenantId, missing.map((m) => m.id), options);
  const rows = await prisma.orderPnlSnapshot.findMany({
    where: { tenantId, orderCreatedAt: { gte: range.start, lt: range.endExclusive } },
    orderBy: { orderCreatedAt: "desc" },
    take: cap + 1,
    select: { summary: true, computedAt: true },
  });
  const truncated = rows.length > cap;
  const kept = truncated ? rows.slice(0, cap) : rows;
  const computedAt = kept.reduce<Date | null>((min, r) => (!min || r.computedAt < min ? r.computedAt : min), null);
  return { summaries: kept.map((r) => r.summary as unknown as OrderPnlSummary), truncated, computedAt };
}
