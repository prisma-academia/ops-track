import { runWithContext } from "@/lib/db/tenant-context";
import { logger } from "@/lib/logger";
import { drainOutbox, type DrainReport } from "./relay";
import { outboxRegistry } from "./registry";

/**
 * Drain soon after the response is sent. Uses Next's `after()` inside a
 * request; outside one (worker, tests, scripts) it does nothing. Never throws:
 * the business change is already committed and the outbox cron delivers
 * anything this misses. `next/server` is loaded lazily so the worker bundle,
 * which ships without it, can import this module.
 */
export function drainSoon(batch = 20): void {
  import("next/server")
    .then(({ after }) => after(() => runOutbox({ batch }).then(() => undefined)))
    .catch(() => {
      // not in a request scope (or no Next runtime): the outbox cron will deliver
    });
}

/** Drain due outbox events in platform context. Never throws (callers are crons and `after()`). */
export async function runOutbox(opts: { batch?: number } = {}): Promise<DrainReport | null> {
  try {
    return await runWithContext({ mode: "platform", tenantId: null }, () => drainOutbox(outboxRegistry(), opts));
  } catch (err) {
    logger.error({ err }, "outbox_drain_failed");
    return null;
  }
}
