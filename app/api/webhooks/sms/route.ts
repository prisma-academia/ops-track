import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { logger } from "@/lib/logger";
import { runWithContext } from "@/lib/db/tenant-context";
import { parseSmsReceipts, verifySmsWebhookToken } from "@/lib/comms/sms";
import { applyNotificationReceipts } from "@/lib/notifications/phone-channels";
import { applySmsBroadcastReceipts } from "@/lib/comms/broadcast-sender";

export const dynamic = "force-dynamic";

/**
 * NOT-004: SMS delivery reports. Point the provider's delivery-report URL at
 * this route with the shared token in the `x-webhook-token` header or a
 * `token` query value. A report only marks a sent notification or broadcast
 * message delivered or failed; unknown message ids are ignored, and the answer is 200 once
 * authenticated so the provider does not retry reports we cannot match.
 */
export const POST = defineRoute({
  auth: { kind: "public" },
  csrf: false,
  idempotent: false,
  handler: async ({ request }) => {
    if (!process.env.SMS_WEBHOOK_TOKEN) {
      logger.error("sms_webhook_token_missing");
      throw new DomainError(503, "sms_webhook_not_configured", "SMS delivery reports are not set up on this server.");
    }
    const token = request.headers.get("x-webhook-token") ?? new URL(request.url).searchParams.get("token");
    if (!verifySmsWebhookToken(token)) throw new DomainError(401, "unauthorized", "Unknown caller.");
    let payload: unknown;
    try {
      payload = JSON.parse(await request.text());
    } catch {
      throw new DomainError(400, "validation_error", "The body is not JSON.");
    }
    const receipts = parseSmsReceipts(payload);
    if (!receipts.length) return { applied: 0 };
    // Notification deliveries, then broadcast messages (NOT-004 follow-up); unknown ids match neither.
    const applied = await runWithContext({ mode: "platform", tenantId: null }, async () => (await applyNotificationReceipts("SMS", receipts)) + (await applySmsBroadcastReceipts(receipts)));
    return { applied };
  },
});
