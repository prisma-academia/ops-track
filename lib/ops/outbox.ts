import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { requeueDead } from "@/lib/outbox/relay";
import { sendOpsAlert } from "@/lib/ops/alerts";

/**
 * CON-011: background queue (outbox) health and the two console actions on a
 * failed item. "Failed" = DEAD (gave up after 8 tries) or PENDING with at
 * least one failed try (waiting for its next retry).
 */
const FAILED_WHERE = { OR: [{ status: "DEAD" as const }, { status: "PENDING" as const, attempts: { gt: 0 } }] };

export async function outboxHealth(now = new Date(), limit = 100) {
  const [byStatus, byType, oldestDue, failing] = await Promise.all([
    prisma.outboxEvent.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.outboxEvent.groupBy({ by: ["type", "status"], where: { status: { in: ["PENDING", "DEAD"] } }, _count: { _all: true } }),
    prisma.outboxEvent.findFirst({ where: { status: "PENDING", availableAt: { lte: now } }, orderBy: { occurredAt: "asc" }, select: { occurredAt: true } }),
    prisma.outboxEvent.findMany({
      where: FAILED_WHERE,
      orderBy: { occurredAt: "desc" },
      take: limit,
      select: { id: true, type: true, tenantId: true, status: true, attempts: true, lastError: true, occurredAt: true, availableAt: true },
    }),
  ]);
  const count = (s: string) => byStatus.find((r) => r.status === s)?._count._all ?? 0;
  const [retrying, due] = await Promise.all([
    prisma.outboxEvent.count({ where: { status: "PENDING", attempts: { gt: 0 } } }),
    prisma.outboxEvent.count({ where: { status: "PENDING", availableAt: { lte: now } } }),
  ]);
  const types = new Map<string, { type: string; pending: number; dead: number }>();
  for (const r of byType) {
    const t = types.get(r.type) ?? { type: r.type, pending: 0, dead: 0 };
    if (r.status === "PENDING") t.pending = r._count._all;
    else t.dead = r._count._all;
    types.set(r.type, t);
  }
  return {
    counts: { pending: count("PENDING"), due, retrying, dead: count("DEAD"), done: count("DONE"), discarded: count("DISCARDED") },
    oldestDueAgeSeconds: oldestDue ? Math.max(0, Math.round((now.getTime() - oldestDue.occurredAt.getTime()) / 1000)) : null,
    byType: [...types.values()].sort((a, b) => b.dead + b.pending - (a.dead + a.pending)),
    failing: failing.map((e) => ({ ...e, occurredAt: e.occurredAt.toISOString(), availableAt: e.availableAt.toISOString() })),
  };
}

/** Retry a failed item now: a DEAD one starts over, a retrying one skips its wait. */
export async function retryOutboxEvent(id: string, now = new Date()) {
  const before = await prisma.outboxEvent.findUnique({ where: { id }, select: { id: true, type: true, tenantId: true, status: true, attempts: true } });
  if (!before) throw new DomainError(404, "not_found", "Queue item not found.");
  if (before.status === "DEAD") {
    if (!(await requeueDead(id))) throw new DomainError(409, "outbox_not_retryable", "This item changed meanwhile. Refresh and try again.");
    return { before, mode: "requeued" as const };
  }
  if (before.status === "PENDING" && before.attempts > 0) {
    const r = await prisma.outboxEvent.updateMany({
      where: { id, status: "PENDING", OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
      data: { availableAt: now },
    });
    if (!r.count) throw new DomainError(409, "outbox_not_retryable", "This item is being delivered right now.");
    return { before, mode: "retry_now" as const };
  }
  throw new DomainError(409, "outbox_not_retryable", "Only failed items can be retried.");
}

/**
 * Discard a failed item: it will never be delivered. Refused while a relay
 * holds it (lockedUntil in the future), so a delivery in flight isn't hidden.
 */
export async function discardOutboxEvent(id: string, reason: string, actorId: string, now = new Date()) {
  const before = await prisma.outboxEvent.findUnique({ where: { id }, select: { id: true, type: true, tenantId: true, status: true, attempts: true, lastError: true } });
  if (!before) throw new DomainError(404, "not_found", "Queue item not found.");
  const r = await prisma.outboxEvent.updateMany({
    where: { id, AND: [FAILED_WHERE, { OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] }] },
    data: { status: "DISCARDED", processedAt: now, lockedUntil: null, lastError: `Discarded by ${actorId}: ${reason}`.slice(0, 1000) },
  });
  if (!r.count) throw new DomainError(409, "outbox_not_discardable", "Only failed items that aren't being delivered can be discarded.");
  return { before };
}

/**
 * CON-011: retry every failed item at once (optionally of one type), e.g. after
 * the mail server is back. Gave-up items start over; retrying ones skip their
 * wait. Items a relay holds right now are left alone.
 */
export async function retryAllFailed(opts: { type?: string | null } = {}, now = new Date()) {
  const type = opts.type ? { type: opts.type } : {};
  const notHeld = { OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] };
  const [dead, retrying] = await prisma.$transaction([
    prisma.outboxEvent.updateMany({ where: { status: "DEAD", ...type }, data: { status: "PENDING", attempts: 0, availableAt: now, lastError: null } }),
    prisma.outboxEvent.updateMany({ where: { status: "PENDING", attempts: { gt: 0 }, availableAt: { gt: now }, ...type, ...notHeld }, data: { availableAt: now } }),
  ]);
  return { requeued: dead.count, retryNow: retrying.count };
}

/** PERF-002 / `14` §SLO: due events should leave the outbox within 2 minutes; alert well past that. */
export const OUTBOX_LAG_ALERT_SECONDS = 10 * 60;

/**
 * PERF-002: the worker's `outbox-lag` job. Measures how long the oldest due
 * PENDING event has waited (the outbox lag) and how many gave up (DEAD), and
 * sends a P2 alert when the lag passes OUTBOX_LAG_ALERT_SECONDS, i.e. the
 * relay is stuck or far behind. The result is kept as the job's last result,
 * so the Operations console shows the lag over time. Never throws for lag
 * alone: the alert is the signal, the job stays green.
 */
export async function checkOutboxLag(now = new Date(), alert = sendOpsAlert) {
  const [oldestDue, due, dead] = await Promise.all([
    prisma.outboxEvent.findFirst({ where: { status: "PENDING", availableAt: { lte: now } }, orderBy: { availableAt: "asc" }, select: { availableAt: true, type: true } }),
    prisma.outboxEvent.count({ where: { status: "PENDING", availableAt: { lte: now } } }),
    prisma.outboxEvent.count({ where: { status: "DEAD" } }),
  ]);
  const lagSeconds = oldestDue ? Math.max(0, Math.round((now.getTime() - oldestDue.availableAt.getTime()) / 1000)) : 0;
  const behind = lagSeconds > OUTBOX_LAG_ALERT_SECONDS;
  if (behind) {
    await alert({
      title: "OpsTrack: background queue is behind",
      message: `The oldest due queue item (${oldestDue?.type ?? "?"}) has waited ${Math.round(lagSeconds / 60)} min; ${due} item(s) are due and ${dead} gave up. Check the worker in Console → Operations.`,
      priority: "P2",
      tags: ["outbox"],
      dedupeKey: "outbox-lag",
    });
  }
  return { lagSeconds, due, dead, alerted: behind };
}
