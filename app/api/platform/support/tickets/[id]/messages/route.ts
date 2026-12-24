import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { StaffReplyInput, staffReply } from "@/lib/support/desk";

/** CON-009: reply to the requester (sent on the ticket's channel) or add an internal note; a macro fills the text. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: StaffReplyInput,
  status: 201,
  handler: async ({ actor, params, body, meta }) => {
    const r = await staffReply(params.id, actor, body);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: r.tenantId, action: body.internal ? "support.ticket.note" : "support.ticket.reply", targetType: "SupportTicket", targetId: params.id, after: { messageId: r.messageId, status: r.status, macroId: body.macroId ?? null, delivery: r.delivery?.status ?? null }, ip: meta.ip, userAgent: meta.userAgent });
    return r;
  },
});
