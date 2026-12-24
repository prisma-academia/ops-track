import { runWithContext } from "@/lib/db/tenant-context";
import { logger } from "@/lib/logger";
import { drainWebhookDeliveries, type WebhookDrainReport } from "./deliver";

/**
 * ARCH-014: send due webhook deliveries in platform context. Called by the
 * worker's outbox loop (every few seconds) and the outbox cron, right after
 * the outbox drain that fans events out. Not called from `drainSoon()`:
 * receivers can be slow, and a request's `after()` should stay short.
 * Never throws.
 */
export async function runWebhookDeliveries(opts: { batch?: number } = {}): Promise<WebhookDrainReport | null> {
  try {
    return await runWithContext({ mode: "platform", tenantId: null }, () => drainWebhookDeliveries(opts));
  } catch (err) {
    logger.error({ err }, "webhook_drain_failed");
    return null;
  }
}
