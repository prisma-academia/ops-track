import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { verifyYusrWebhook, type YusrEvent } from "@/lib/payments/yusr/webhook";
import { processYusrEvent } from "@/lib/billing/process-yusr-event";
import { reportError } from "@/lib/observability/glitchtip";
import type { Prisma } from "@/lib/generated/prisma/client";
import { drainSoon } from "@/lib/outbox/run";

export const dynamic = "force-dynamic";

/**
 * BIL-002: Yusr platform-billing webhook (served on api.<domain>).
 * Verify on the raw body → store once per event id → apply → 200.
 * A processing failure returns 500 so Yusr retries (~22 h); the stored row
 * is reprocessed on the retry because it is not marked processed.
 */
export async function POST(request: Request) {
  const secret = process.env.YUSR_WEBHOOK_SECRET;
  if (!secret) {
    logger.error("yusr_webhook_secret_missing");
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }
  const raw = await request.text();
  if (!verifyYusrWebhook(raw, request.headers.get("x-yusr-signature"), request.headers.get("x-yusr-timestamp"), secret)) {
    return NextResponse.json({ error: "invalid_signature" }, { status: 400 });
  }

  let event: YusrEvent;
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (typeof event?.id !== "string" || typeof event?.type !== "string") {
    return NextResponse.json({ error: "invalid_event" }, { status: 400 });
  }

  // WebhookEvent is platform data (not tenant-scoped): no context needed.
  let row = await prisma.webhookEvent.findUnique({
    where: { provider_eventId: { provider: "yusr", eventId: event.id } },
  });
  if (!row) {
    try {
      row = await prisma.webhookEvent.create({
        data: { provider: "yusr", eventId: event.id, type: event.type, mode: event.mode ?? null, payload: event as unknown as Prisma.InputJsonValue },
      });
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e;
      row = await prisma.webhookEvent.findUnique({ where: { provider_eventId: { provider: "yusr", eventId: event.id } } });
    }
  }
  if (!row) return NextResponse.json({ error: "store_failed" }, { status: 500 });
  if (row.processedAt) return NextResponse.json({ received: true, duplicate: true });

  try {
    const key = process.env.YUSR_SECRET_KEY;
    const mode = key ? (key.startsWith("sk_live_") ? "live" : "test") : undefined;
    const outcome = await processYusrEvent(row.id, mode);
    // Receipt e-mails were queued with the payment; send them after responding.
    drainSoon();
    return NextResponse.json({ received: true, outcome });
  } catch (e) {
    await prisma.webhookEvent
      .update({ where: { id: row.id }, data: { attempts: { increment: 1 }, lastError: String((e as Error)?.message ?? e).slice(0, 500) } })
      .catch(() => undefined);
    logger.error({ err: e, eventId: event.id, type: event.type }, "yusr_webhook_processing_failed");
    void reportError(e, { path: "/api/webhooks/yusr", method: "POST", routeType: "route" });
    return NextResponse.json({ error: "processing_failed" }, { status: 500 });
  }
}
