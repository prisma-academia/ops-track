import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { CATEGORY_TITLES, createStationTicket, withOriginStory } from "@/lib/tickets/ticket-service";
import { CreateTicketBodySchema } from "@/lib/tickets/schemas";
import { stationAssetsRepo, tenantScope } from "@/lib/db/repositories";

/** The station's tickets, newest first. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_TICKETS_READ.key, module: "STATION" },
  handler: async ({ params }) => {
    const repo = stationAssetsRepo(tenantScope());
    await repo.requireStation(params.id);
    return (await repo.tickets(params.id)).map(withOriginStory);
  },
});

/** Raise a ticket at the station (from the mobile app). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_TICKETS_WRITE.key, module: "STATION" },
  body: CreateTicketBodySchema,
  handler: async ({ actor, body, params, meta }) => {
    const stationId = params.id;
    await stationAssetsRepo(tenantScope()).requireStation(stationId);
    const ticket = await createStationTicket({
      tenantId: actor.tenantId,
      stationId,
      raisedById: actor.userId,
      origin: "MOBILE",
      category: body.category,
      title: body.title || CATEGORY_TITLES[body.category],
      description: body.description,
      evidenceUrls: body.evidenceUrls,
      clientId: body.clientId,
      parentTicketId: body.parentTicketId,
      latitude: body.latitude,
      longitude: body.longitude,
      pumpId: body.pumpId,
      nozzleId: body.nozzleId,
    });
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "ticket.create",
      tenantId: actor.tenantId,
      targetType: "Ticket",
      targetId: ticket.id,
      after: { category: ticket.category, origin: ticket.origin } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { ticket };
  },
});
