import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { reportError } from "@/lib/observability/glitchtip";
import { processYusrEvent } from "@/lib/billing/process-yusr-event";
import { yusrModeFromEnv } from "@/lib/payments/yusr/webhook";

/**
 * ARCH-013: re-run stored webhook events that never processed. The webhook
 * route stores every verified event (unique per provider + event id) before
 * applying it; a failure there returns 500 so the provider retries, but a
 * provider eventually gives up, and a bug fix should not need it to resend.
 * This sweep is that safety net. Processing is idempotent and transactional.
 *
 * Backoff: an event is due 2 min × 2^attempts after it arrived (2, 4, 8 … 256
 * min); after MAX_ATTEMPTS it is left for a human (console + error report).
 */
export const MAX_WEBHOOK_ATTEMPTS = 8;
const BASE_DELAY_MS = 2 * 60_000;
const SCAN = 200;
const BATCH = 50;

export function webhookRetryDue(ev: { receivedAt: Date; attempts: number }, now: Date): boolean {
  return ev.attempts < MAX_WEBHOOK_ATTEMPTS && now.getTime() - ev.receivedAt.getTime() >= BASE_DELAY_MS * 2 ** ev.attempts;
}

type Processor = (webhookEventId: string) => Promise<unknown>;

export async function retryPendingWebhooks(
  now: Date = new Date(),
  process: Processor = (id) => processYusrEvent(id, yusrModeFromEnv()),
): Promise<{ scanned: number; processed: number; failed: number; gaveUp: number }> {
  const pending = await prisma.webhookEvent.findMany({
    where: { provider: "yusr", processedAt: null, attempts: { lt: MAX_WEBHOOK_ATTEMPTS }, receivedAt: { lte: new Date(now.getTime() - BASE_DELAY_MS) } },
    orderBy: { receivedAt: "asc" },
    take: SCAN,
    select: { id: true, eventId: true, type: true, receivedAt: true, attempts: true },
  });
  const due = pending.filter((ev) => webhookRetryDue(ev, now)).slice(0, BATCH);

  let processed = 0;
  let failed = 0;
  let gaveUp = 0;
  for (const ev of due) {
    try {
      await process(ev.id);
      processed++;
    } catch (e) {
      failed++;
      const attempts = ev.attempts + 1;
      await prisma.webhookEvent
        .update({ where: { id: ev.id }, data: { attempts: { increment: 1 }, lastError: String((e as Error)?.message ?? e).slice(0, 500) } })
        .catch(() => undefined);
      if (attempts >= MAX_WEBHOOK_ATTEMPTS) {
        gaveUp++;
        logger.error({ err: e, eventId: ev.eventId, type: ev.type, attempts }, "webhook_retry_gave_up");
        void reportError(e, { path: "job:webhook-retry", method: "JOB", routeType: "route" });
      } else {
        logger.warn({ err: e, eventId: ev.eventId, type: ev.type, attempts }, "webhook_retry_failed");
      }
    }
  }
  return { scanned: pending.length, processed, failed, gaveUp };
}
