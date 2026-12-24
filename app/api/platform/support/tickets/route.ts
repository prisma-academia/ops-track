import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { ConsoleCreateInput, ConsoleTicketQuery, createConsoleTicket, listConsoleTickets } from "@/lib/support/desk";

/** CON-009: the support inbox with SLA state, filterable by status, priority, channel, assignee and workspace. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  query: ConsoleTicketQuery,
  handler: async ({ actor, query }) => listConsoleTickets(query, actor.userId),
});

/** CON-009: log a ticket for a phone call or a visit (assigned to whoever logs it). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: ConsoleCreateInput,
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const ticket = await createConsoleTicket(actor.userId, body);
    // The requester's contact details stay on the ticket, not in the audit row.
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: body.tenantId, action: "support.ticket.create", targetType: "SupportTicket", targetId: ticket.id, after: { number: ticket.number, priority: body.priority }, ip: meta.ip, userAgent: meta.userAgent });
    return { ticket };
  },
});
