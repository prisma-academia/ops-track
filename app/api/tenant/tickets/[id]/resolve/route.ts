import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { resolveTicket } from "@/lib/tickets/ticket-service";
import { ResolveTicketSchema } from "@/lib/tickets/schemas";

/** Approve, reject or resolve a ticket, with a remark. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_TICKETS_WRITE.key, module: "STATION" },
  body: ResolveTicketSchema,
  handler: async ({ actor, params, body }) => {
    const ticket = await resolveTicket({ ticketId: params.id, tenantId: actor.tenantId, actorUserId: actor.userId, action: body.action, remark: body.remark });
    return { ticket };
  },
});
