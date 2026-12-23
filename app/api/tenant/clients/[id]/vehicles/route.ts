import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { clientsRepo, tenantScope } from "@/lib/db/repositories";

const CreateVehicleSchema = z.object({
  plateNumber: z.string().min(2).max(20).transform((v) => v.toUpperCase().trim()),
  makeModel: z.string().max(100).optional().nullable(),
  fuelType: z.enum(["PMS", "AGO", "DPK", "LPG"]),
  tankCapacity: z.number().positive().max(5000),
  dailyLimitLiters: z.number().positive().optional().nullable(),
});

/** Every vehicle on a client account, newest first. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_READ.key },
  handler: async ({ params }) => {
    const repo = clientsRepo(tenantScope());
    await repo.requireClient(params.id);
    return { vehicles: await repo.listVehicles(params.id) };
  },
});

/** Register a vehicle on a client account (plates are unique per client). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key },
  body: CreateVehicleSchema,
  handler: async ({ actor, body, params, meta }) => {
    const repo = clientsRepo(tenantScope());
    await repo.requireClient(params.id);
    const vehicle = await repo.createVehicle(params.id, body);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "client.vehicle.create",
      tenantId: actor.tenantId,
      targetType: "ClientVehicle",
      targetId: vehicle.id,
      after: vehicle as unknown as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { vehicle };
  },
});
