import { prisma } from "@/lib/db/client";
import { open } from "@/lib/crypto/secret-box";
import { logger } from "@/lib/logger";
import { SIGNATURE_HEADER, signatureHeader } from "./signing";
import { postSigned, type SendResult } from "./sender";
import { notifyEndpointDisabled } from "./disabled-notice";

/**
 * ARCH-014: webhook delivery with retries, backoff and a log of every attempt.
 *
 * Automatic attempts follow RETRY_MINUTES (1 min → 24 h, about 2 days in all);
 * after MAX_ATTEMPTS the delivery is FAILED and waits for a person to replay
 * it. Each HTTP call is a WebhookDeliveryAttempt row. Deliveries are claimed
 * with a compare-and-set lock, so several workers can drain at once.
 *
 * Endpoint health: 410 Gone disables the endpoint at once; otherwise it is
 * disabled after DISABLE_AFTER_FAILURES failed attempts in a row with no
 * success for DISABLE_QUIET_HOURS. Pending deliveries of a paused or disabled
 * endpoint wait; the retention job removes the log after LOG_RETENTION_DAYS.
 *
 * Context-agnostic: the drain runs in platform context; manual sends (test,
 * replay) run in the caller's context, which owns the rows.
 */
export const MAX_ATTEMPTS = 8;
export const RETRY_MINUTES = [1, 5, 30, 120, 360, 720, 1440] as const;
export const DISABLE_AFTER_FAILURES = 30;
export const DISABLE_QUIET_HOURS = 72;
export const LOG_RETENTION_DAYS = 30;
const LOCK_MS = 2 * 60_000;
const MINUTE = 60_000;

export type AttemptTrigger = "auto" | "replay" | "test";

/** Wait after the `attempt`-th failed automatic attempt (1-based). */
export function retryDelayMs(attempt: number): number {
  const i = Math.min(Math.max(attempt, 1), RETRY_MINUTES.length) - 1;
  return RETRY_MINUTES[i]! * MINUTE;
}

function signingSecrets(e: { secretSealed: string; previousSecretSealed: string | null; previousSecretExpiresAt: Date | null }, now: Date): string[] {
  const out = [open(e.secretSealed)];
  if (e.previousSecretSealed && e.previousSecretExpiresAt && e.previousSecretExpiresAt > now) out.push(open(e.previousSecretSealed));
  return out;
}

export type AttemptOutcome = { ok: boolean; statusCode: number | null; error: string | null; status: "PENDING" | "DELIVERED" | "FAILED"; attempt: number };

/** One HTTP attempt for a delivery (already claimed, or sent by hand). Records the attempt and the new state. */
export async function attemptDelivery(deliveryId: string, trigger: AttemptTrigger, opts: { now?: () => Date; send?: typeof postSigned } = {}): Promise<AttemptOutcome | null> {
  const clock = opts.now ?? (() => new Date());
  const send = opts.send ?? postSigned;
  const d = await prisma.webhookDelivery.findUnique({ where: { id: deliveryId }, include: { endpoint: true } });
  if (!d) return null;
  const e = d.endpoint;
  const number = d.attempts + 1;

  let result: SendResult;
  try {
    const { header } = signatureHeader(signingSecrets(e, clock()), d.body, clock());
    result = await send(e.url, d.body, {
      "user-agent": "OpsTrack-Webhooks/1.0",
      [SIGNATURE_HEADER.toLowerCase()]: header,
      "opstrack-event-id": d.eventId,
      "opstrack-event-type": d.eventType,
      "opstrack-delivery-id": d.id,
      "opstrack-delivery-attempt": String(number),
    });
  } catch (err) {
    result = { ok: false, statusCode: null, durationMs: 0, responseBody: null, error: String((err as Error)?.message ?? err).slice(0, 500) };
  }

  const now = clock();
  await prisma.webhookDeliveryAttempt.create({
    data: {
      tenantId: d.tenantId,
      deliveryId: d.id,
      number,
      trigger,
      ok: result.ok,
      statusCode: result.statusCode,
      durationMs: result.durationMs,
      responseBody: result.responseBody,
      error: result.error,
      requestedAt: now,
    },
  });

  if (result.ok) {
    await prisma.webhookDelivery.updateMany({
      where: { id: d.id },
      data: { status: "DELIVERED", attempts: number, deliveredAt: now, lastStatusCode: result.statusCode, lastError: null, lockedUntil: null },
    });
    await prisma.webhookEndpoint.updateMany({ where: { id: e.id }, data: { consecutiveFailures: 0, lastSuccessAt: now, lastDeliveryAt: now } });
    return { ok: true, statusCode: result.statusCode, error: null, status: "DELIVERED", attempt: number };
  }

  // Manual sends get one try; automatic ones retry until MAX_ATTEMPTS.
  const final = trigger !== "auto" || number >= MAX_ATTEMPTS || result.statusCode === 410;
  const status = final ? "FAILED" : "PENDING";
  await prisma.webhookDelivery.updateMany({
    where: { id: d.id },
    data: {
      status,
      attempts: number,
      lastStatusCode: result.statusCode,
      lastError: result.error,
      lockedUntil: null,
      ...(final ? {} : { nextAttemptAt: new Date(now.getTime() + retryDelayMs(number)) }),
    },
  });

  const failures = e.consecutiveFailures + 1;
  const quietSince = e.lastSuccessAt ?? e.createdAt;
  const gone = result.statusCode === 410;
  const tooMany = failures >= DISABLE_AFTER_FAILURES && now.getTime() - quietSince.getTime() >= DISABLE_QUIET_HOURS * 3_600_000;
  await prisma.webhookEndpoint.updateMany({
    where: { id: e.id },
    data: { consecutiveFailures: { increment: 1 }, lastDeliveryAt: now },
  });
  if (e.status === "ACTIVE" && (gone || tooMany)) {
    const disabledReason = gone ? "The receiver answered 410 Gone." : `${failures} failed attempts in a row and no success for ${DISABLE_QUIET_HOURS} hours.`;
    // Compare-and-set: only the attempt that actually disables the endpoint sends the notice.
    const disabled = await prisma.webhookEndpoint.updateMany({ where: { id: e.id, status: "ACTIVE" }, data: { status: "DISABLED", disabledReason } });
    if (disabled.count) {
      logger.warn({ endpointId: e.id, tenantId: e.tenantId, failures }, "webhook_endpoint_disabled");
      // ARCH-014 follow-up: tell the workspace owners (or the console on-call channel).
      await notifyEndpointDisabled(e, disabledReason);
    }
  }
  return { ok: false, statusCode: result.statusCode, error: result.error, status, attempt: number };
}

export type WebhookDrainReport = { claimed: number; delivered: number; retried: number; failed: number; skipped: number };

/** Send due deliveries of active endpoints (worker and outbox cron). Run in platform context. */
export async function drainWebhookDeliveries(opts: { batch?: number; concurrency?: number; now?: () => Date; send?: typeof postSigned } = {}): Promise<WebhookDrainReport> {
  const { batch = 25, concurrency = 5 } = opts;
  const clock = opts.now ?? (() => new Date());
  const report: WebhookDrainReport = { claimed: 0, delivered: 0, retried: 0, failed: 0, skipped: 0 };
  const now = clock();
  const due = await prisma.webhookDelivery.findMany({
    where: { status: "PENDING", nextAttemptAt: { lte: now }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }], endpoint: { status: "ACTIVE" } },
    orderBy: { nextAttemptAt: "asc" },
    take: batch,
    select: { id: true, attempts: true },
  });

  const claimed: string[] = [];
  for (const c of due) {
    const r = await prisma.webhookDelivery.updateMany({
      where: { id: c.id, status: "PENDING", attempts: c.attempts, OR: [{ lockedUntil: null }, { lockedUntil: { lt: clock() } }] },
      data: { lockedUntil: new Date(clock().getTime() + LOCK_MS) },
    });
    if (r.count) claimed.push(c.id);
    else report.skipped++;
  }
  report.claimed = claimed.length;

  for (let i = 0; i < claimed.length; i += concurrency) {
    const slice = claimed.slice(i, i + concurrency);
    const outcomes = await Promise.allSettled(slice.map((id) => attemptDelivery(id, "auto", opts)));
    for (const o of outcomes) {
      if (o.status === "rejected") {
        logger.error({ err: o.reason }, "webhook_delivery_crashed");
        report.retried++;
        continue;
      }
      if (!o.value) continue;
      if (o.value.status === "DELIVERED") report.delivered++;
      else if (o.value.status === "FAILED") report.failed++;
      else report.retried++;
    }
  }
  return report;
}

/** Retention: drop deliveries (and their attempts) older than LOG_RETENTION_DAYS. Platform context. */
export async function purgeWebhookLog(now = new Date()): Promise<{ deliveries: number }> {
  const before = new Date(now.getTime() - LOG_RETENTION_DAYS * 86_400_000);
  const r = await prisma.webhookDelivery.deleteMany({ where: { createdAt: { lt: before } } });
  return { deliveries: r.count };
}
