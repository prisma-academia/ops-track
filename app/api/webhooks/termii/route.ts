import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { runWithContext } from "@/lib/db/tenant-context";
import { parseTermiiReports, verifyTermiiSignature } from "@/lib/comms/termii";
import { applyNotificationReceipts, recordSmsProviderStatus } from "@/lib/notifications/phone-channels";
import { applySmsBroadcastReceipts } from "@/lib/comms/broadcast-sender";

export const dynamic = "force-dynamic";

/**
 * NOT-004: Termii delivery reports. Set the account's delivery-report URL to
 * this route. Each report is signed: `X-Termii-Signature` is HMAC-SHA512 of
 * the raw body with TERMII_WEBHOOK_SECRET (hex), checked in constant time
 * before the body is read. The provider's status text is kept on the matching
 * SMS deliveries; final states mark the notification delivery or broadcast
 * message delivered or failed. Unknown message ids are ignored and still
 * answer 200, so Termii does not retry reports we cannot match.
 */
export const POST = defineRoute({
  auth: {
    kind: "webhook",
    provider: "termii",
    configured: () => (process.env.TERMII_WEBHOOK_SECRET ?? "").trim().length >= 16,
    verify: (rawBody, request) => verifyTermiiSignature(rawBody, request.headers.get("x-termii-signature")),
  },
  handler: async ({ rawBody }) => {
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody ?? "");
    } catch {
      throw new DomainError(400, "validation_error", "The body is not JSON.");
    }
    const reports = parseTermiiReports(payload);
    if (!reports.length) return { applied: 0, recorded: 0 };
    const at = new Date();
    const receipts = reports.flatMap((r) => (r.outcome ? [{ providerMessageId: r.messageId, status: r.outcome, at }] : []));
    return runWithContext({ mode: "platform", tenantId: null }, async () => {
      const recorded = await recordSmsProviderStatus(reports);
      const applied = receipts.length ? (await applyNotificationReceipts("SMS", receipts)) + (await applySmsBroadcastReceipts(receipts)) : 0;
      return { applied, recorded };
    });
  },
});
