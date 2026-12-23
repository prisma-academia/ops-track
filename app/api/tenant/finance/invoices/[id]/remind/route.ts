import { audit } from "@/lib/auth/audit";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { sendReminderNow } from "@/lib/finance/reminders";

/** FIN-003: "Send reminder now" for one unpaid issued invoice (once a day at most; says where to pay, FIN-009). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  handler: async ({ actor, params, meta }) => {
    const id = (params as { id: string }).id;
    const sent = await sendReminderNow(actor, id);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "client_invoice.remind", targetType: "ClientInvoice", targetId: id,
      after: { sentTo: sent.sentTo, sentAt: sent.sentAt }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return sent;
  },
});
