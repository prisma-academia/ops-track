import { audit } from "@/lib/auth/audit";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { sendPaymentReceipt } from "@/lib/finance/receipt-email";

function safeDecode(v: string) {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

/** FIN-002: e-mail (or e-mail again) the receipt for one recorded client payment, by its reference. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  rateLimit: { name: "receipt-email", limit: 20, windowSeconds: 15 * 60 },
  handler: async ({ actor, params, meta }) => {
    const reference = safeDecode((params as { reference: string }).reference);
    const sent = await sendPaymentReceipt(actor.tenantId, reference);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "client_payment.receipt_emailed", targetType: "ClientPayment", targetId: reference,
      after: { sentTo: sent.sentTo, total: sent.total }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return sent;
  },
});
