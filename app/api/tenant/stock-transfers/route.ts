import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { listTransfers, sendTransfer, transferOptions } from "@/lib/inventory/transfers";

/** INV-003: transfers between the tenant's stations (optionally one station's), with the stations and tanks for the forms. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  query: z.object({ stationId: z.string().optional(), status: z.enum(["IN_TRANSIT", "RECEIVED", "CANCELLED"]).optional() }),
  handler: async ({ actor, query }) => {
    const [transfers, stations] = await Promise.all([listTransfers(actor.tenantId, { stationId: query.stationId, status: query.status }), transferOptions(actor.tenantId)]);
    return { transfers: transfers.map(({ sentById, ...t }) => ({ ...t, sentByMe: sentById === actor.userId })), stations };
  },
});

/** INV-003: send product from a tank to another station (in transit; the source book goes down now). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATION_DAY_OPERATE.key, module: "STATION" },
  body: z.object({
    fromTankId: z.string().min(1),
    toStationId: z.string().min(1),
    toTankId: z.string().optional().nullable(),
    litres: z.coerce.number().positive().max(1_000_000),
    sentAt: z.coerce.date().optional().nullable(),
    reference: z.string().trim().max(80).optional().nullable(),
    note: z.string().trim().max(500).optional().nullable(),
  }),
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const t = await sendTransfer(actor, body);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "stock_transfer.sent", targetType: "StockTransfer", targetId: t.id, after: { fromTankId: t.fromTankId, toStationId: t.toStationId, litres: body.litres, reference: t.reference }, ip: meta.ip, userAgent: meta.userAgent });
    return { transfer: { id: t.id, status: t.status } };
  },
});
