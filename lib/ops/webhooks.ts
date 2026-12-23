import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { processYusrEvent, type ProcessOutcome } from "@/lib/billing/process-yusr-event";
import { yusrModeFromEnv } from "@/lib/payments/yusr/webhook";
import { MAX_WEBHOOK_ATTEMPTS } from "@/lib/billing/webhook-retry";
import type { Prisma } from "@/lib/generated/prisma/client";

/**
 * CON-011: inbound webhook delivery log (the `webhook_events` store, ARCH-013)
 * and replay. Only providers whose verified payload is stored can be
 * replayed: today that is Yusr. Paystack events are applied inline and not
 * stored, so they don't appear here.
 */
export const REPLAYABLE_PROVIDERS = new Set(["yusr"]);

export type WebhookFilter = "all" | "failed" | "waiting" | "processed";

function whereFor(filter: WebhookFilter, provider?: string): Prisma.WebhookEventWhereInput {
  const base: Prisma.WebhookEventWhereInput = provider ? { provider } : {};
  switch (filter) {
    case "failed":
      return { ...base, processedAt: null, attempts: { gt: 0 } };
    case "waiting":
      return { ...base, processedAt: null, attempts: 0 };
    case "processed":
      return { ...base, processedAt: { not: null } };
    default:
      return base;
  }
}

export function webhookState(e: { processedAt: Date | null; attempts: number; lastError: string | null }) {
  if (e.processedAt) return e.lastError === "needs_review" ? "needs_review" : "processed";
  if (e.attempts >= MAX_WEBHOOK_ATTEMPTS) return "gave_up";
  return e.attempts > 0 ? "failed" : "waiting";
}

export async function webhookLog(opts: { filter?: WebhookFilter; provider?: string; limit?: number } = {}) {
  const filter = opts.filter ?? "all";
  const [rows, failed, waiting] = await Promise.all([
    prisma.webhookEvent.findMany({
      where: whereFor(filter, opts.provider),
      orderBy: { receivedAt: "desc" },
      take: Math.min(200, opts.limit ?? 100),
      select: { id: true, provider: true, eventId: true, type: true, mode: true, receivedAt: true, processedAt: true, attempts: true, lastError: true },
    }),
    prisma.webhookEvent.count({ where: whereFor("failed", opts.provider) }),
    prisma.webhookEvent.count({ where: whereFor("waiting", opts.provider) }),
  ]);
  return {
    counts: { failed, waiting },
    events: rows.map((e) => ({
      ...e,
      receivedAt: e.receivedAt.toISOString(),
      processedAt: e.processedAt?.toISOString() ?? null,
      state: webhookState(e),
      replayable: !e.processedAt && REPLAYABLE_PROVIDERS.has(e.provider),
    })),
  };
}

/**
 * Re-run a stored event that hasn't processed. Processing is idempotent and
 * transactional; a failure is recorded on the row (like the retry job) and
 * reported as replay_failed.
 */
export async function replayWebhookEvent(id: string): Promise<{ before: { provider: string; eventId: string; type: string; attempts: number }; outcome: ProcessOutcome }> {
  const e = await prisma.webhookEvent.findUnique({ where: { id }, select: { id: true, provider: true, eventId: true, type: true, attempts: true, processedAt: true } });
  if (!e) throw new DomainError(404, "not_found", "Webhook event not found.");
  if (!REPLAYABLE_PROVIDERS.has(e.provider)) throw new DomainError(409, "replay_unsupported", "Events from this provider can't be replayed from the console.");
  if (e.processedAt) throw new DomainError(409, "already_processed", "This event was already processed.");
  const before = { provider: e.provider, eventId: e.eventId, type: e.type, attempts: e.attempts };
  try {
    return { before, outcome: await processYusrEvent(id, yusrModeFromEnv()) };
  } catch (err) {
    const message = String((err as Error)?.message ?? err).slice(0, 500);
    await prisma.webhookEvent.update({ where: { id }, data: { attempts: { increment: 1 }, lastError: message } }).catch(() => undefined);
    throw new DomainError(502, "replay_failed", `The event still fails: ${message}`);
  }
}
