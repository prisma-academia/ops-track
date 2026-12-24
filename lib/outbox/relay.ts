import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import type { OutboxEvent } from "@/lib/generated/prisma/client";

/**
 * ARCH-005 relay: claims due events with a compare-and-set (no raw SQL — the
 * tenant guard forbids it), runs every subscriber that has not handled the
 * event yet, and records each success in ProcessedEvent. Failures back off
 * exponentially; after `maxAttempts` the event is DEAD and shows in the
 * console exceptions view. Safe to run from several replicas at once.
 * Run in platform context.
 */
export type Subscriber = { name: string; handle: (event: OutboxEvent) => Promise<void> };
export type Registry = Record<string, Subscriber[]>;

export type DrainReport = { claimed: number; done: number; retried: number; dead: number; skipped: number };

const MINUTE = 60_000;
export function backoffMs(attempt: number): number {
  // 1, 2, 4, 8, 16, 32, 60, 60 … minutes
  return Math.min(60, 2 ** Math.max(0, attempt - 1)) * MINUTE;
}

export async function drainOutbox(
  registry: Registry,
  opts: { batch?: number; maxAttempts?: number; lockMs?: number; now?: () => Date } = {},
): Promise<DrainReport> {
  const { batch = 50, maxAttempts = 8, lockMs = 5 * MINUTE } = opts;
  const clock = opts.now ?? (() => new Date());
  const report: DrainReport = { claimed: 0, done: 0, retried: 0, dead: 0, skipped: 0 };
  const now = clock();
  // Only claim types this relay can handle: an unknown type waits (visible as
  // backlog) instead of being marked done without anyone acting on it.
  const types = Object.keys(registry).filter((t) => (registry[t]?.length ?? 0) > 0);
  if (!types.length) return report;
  const candidates = await prisma.outboxEvent.findMany({
    where: { status: "PENDING", type: { in: types }, availableAt: { lte: now }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
    orderBy: { occurredAt: "asc" },
    take: batch,
  });

  for (const c of candidates) {
    // Claim: only the caller whose CAS matches the row it read owns it.
    const claimed = await prisma.outboxEvent.updateMany({
      where: { id: c.id, status: "PENDING", attempts: c.attempts, OR: [{ lockedUntil: null }, { lockedUntil: { lt: clock() } }] },
      data: { lockedUntil: new Date(clock().getTime() + lockMs), attempts: { increment: 1 } },
    });
    if (!claimed.count) {
      report.skipped++;
      continue;
    }
    report.claimed++;
    const event = { ...c, attempts: c.attempts + 1 };
    const subscribers = registry[event.type] ?? [];
    let error: unknown = null;
    const done = new Set(
      (await prisma.processedEvent.findMany({ where: { eventId: event.id }, select: { subscriber: true } })).map((p) => p.subscriber),
    );
    for (const s of subscribers) {
      if (done.has(s.name)) continue;
      try {
        await s.handle(event);
        await prisma.processedEvent.createMany({ data: [{ eventId: event.id, subscriber: s.name }], skipDuplicates: true });
      } catch (err) {
        error = err;
        logger.warn({ err, eventId: event.id, type: event.type, subscriber: s.name, attempt: event.attempts }, "outbox_subscriber_failed");
      }
    }

    if (!error) {
      await prisma.outboxEvent.update({ where: { id: event.id }, data: { status: "DONE", processedAt: clock(), lockedUntil: null, lastError: null } });
      report.done++;
    } else if (event.attempts >= maxAttempts) {
      await prisma.outboxEvent.update({ where: { id: event.id }, data: { status: "DEAD", lockedUntil: null, lastError: String((error as Error)?.message ?? error).slice(0, 1000) } });
      logger.error({ eventId: event.id, type: event.type }, "outbox_event_dead");
      report.dead++;
    } else {
      await prisma.outboxEvent.update({
        where: { id: event.id },
        data: { lockedUntil: null, availableAt: new Date(clock().getTime() + backoffMs(event.attempts)), lastError: String((error as Error)?.message ?? error).slice(0, 1000) },
      });
      report.retried++;
    }
  }
  return report;
}

/** Re-queue a DEAD event (console action). */
export async function requeueDead(id: string): Promise<boolean> {
  const r = await prisma.outboxEvent.updateMany({ where: { id, status: "DEAD" }, data: { status: "PENDING", attempts: 0, availableAt: new Date(), lastError: null } });
  return r.count === 1;
}
