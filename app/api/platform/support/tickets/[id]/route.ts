import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { TicketUpdateInput, consoleTicketDetail, updateConsoleTicket } from "@/lib/support/desk";

/** CON-009: one ticket with every message, internal notes included. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async ({ params }) => consoleTicketDetail(params.id),
});

/** CON-009: change status or priority (SLA targets follow), assign, or link the ticket to a workspace. */
export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: TicketUpdateInput,
  handler: async ({ actor, params, body, meta }) => {
    const r = await updateConsoleTicket(params.id, body);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: r.after.tenantId, action: "support.ticket.update", targetType: "SupportTicket", targetId: params.id, before: r.before, after: r.after, ip: meta.ip, userAgent: meta.userAgent });
    return r.after;
  },
});
