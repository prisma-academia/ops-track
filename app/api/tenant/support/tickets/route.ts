import { defineRoute } from "@/lib/api/define-route";
import { OpenTicketInput, listTenantTickets, openTenantTicket } from "@/lib/support/desk";

/** CON-009: the workspace's support tickets (owners see all, others the ones they raised). */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  handler: async ({ actor }) => ({ tickets: await listTenantTickets(actor) }),
});

/** CON-009: ask OpsTrack support for help (in-app Help page). */
export const POST = defineRoute({
  auth: { kind: "tenant" },
  body: OpenTicketInput,
  status: 201,
  handler: async ({ actor, body }) => ({ ticket: await openTenantTicket(actor, body) }),
});
