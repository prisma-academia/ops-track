import { NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { runWithContext } from "@/lib/db/tenant-context";
import { parseEvolutionInbound, parseEvolutionReceipts, verifyWhatsAppWebhookToken } from "@/lib/comms/whatsapp";
import { ingestInbound } from "@/lib/support/desk";
import { applyWhatsAppReceipts } from "@/lib/comms/broadcast-sender";
import { applyNotificationReceipts } from "@/lib/notifications/phone-channels";
import { tryDriverWhatsAppCheckIn } from "@/lib/fleet/driver-whatsapp";

export const dynamic = "force-dynamic";

/**
 * CON-006: WhatsApp delivery receipts (Evolution API `messages.update`
 * webhook). Point the instance's webhook at this URL with the shared token in
 * the `x-webhook-token` header or a `token` query value. Receipts only move a
 * broadcast message forward (sent → delivered → read) or mark it failed;
 * NOT-004: they also mark notification deliveries delivered or failed;
 * unknown message ids are ignored. Always 200 once authenticated, so the
 * provider does not retry receipts we cannot match.
 *
 * CON-009: incoming text messages (`messages.upsert`) become support desk
 * tickets or replies on the sender's open ticket (deduped on the message id).
 * FLT-011 follow-up: a driver on a trip replying LOADED / DEPARTED / ARRIVED…
 * is checked in on the trip instead (lib/fleet/driver-whatsapp.ts).
 */
export async function POST(request: Request) {
  if (!process.env.WHATSAPP_WEBHOOK_TOKEN) {
    logger.error("whatsapp_webhook_token_missing");
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }
  const token = request.headers.get("x-webhook-token") ?? new URL(request.url).searchParams.get("token");
  if (!verifyWhatsAppWebhookToken(token)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let payload: unknown;
  try {
    payload = JSON.parse(await request.text());
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const inbound = parseEvolutionInbound(payload);
  if (inbound.length) {
    try {
      const results = await runWithContext({ mode: "platform", tenantId: null }, async () => {
        const out: string[] = [];
        for (const m of inbound) {
          const checkIn = await tryDriverWhatsAppCheckIn(m);
          if (checkIn) {
            out.push(`driver_${checkIn}`);
            continue;
          }
          out.push((await ingestInbound({ channel: "WHATSAPP", from: m.from, name: m.name, body: m.text, externalId: `wa:${m.providerMessageId}` })).outcome);
        }
        return out;
      });
      return NextResponse.json({ ok: true, support: results });
    } catch (err) {
      logger.error({ err }, "whatsapp_support_inbound_failed");
      return NextResponse.json({ error: "processing_failed" }, { status: 500 });
    }
  }
  const receipts = parseEvolutionReceipts(payload);
  if (!receipts.length) return NextResponse.json({ ok: true, applied: 0 });
  try {
    const applied = await runWithContext({ mode: "platform", tenantId: null }, async () => (await applyWhatsAppReceipts(receipts)) + (await applyNotificationReceipts("MESSAGE", receipts)));
    return NextResponse.json({ ok: true, applied });
  } catch (err) {
    logger.error({ err }, "whatsapp_receipts_failed");
    return NextResponse.json({ error: "processing_failed" }, { status: 500 });
  }
}
