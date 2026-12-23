import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { clientsRepo, tenantScope } from "@/lib/db/repositories";

const UpdateVehicleSchema = z.object({
  plateNumber: z.string().min(2).max(20).transform((v) => v.toUpperCase().trim()).optional(),
  makeModel: z.string().max(100).optional().nullable(),
  fuelType: z.enum(["PMS", "AGO", "DPK", "LPG"]).optional(),
  tankCapacity: z.number().positive().max(5000).optional(),
  dailyLimitLiters: z.number().positive().optional().nullable(),
  isActive: z.boolean().optional(),
});

/** Change a client's vehicle; fields left out keep their value. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key },
  body: UpdateVehicleSchema,
  handler: async ({ actor, body, params, meta }) => {
    const { before, updated } = await clientsRepo(tenantScope()).updateVehicle(params.id, params.vehicleId, body);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "client.vehicle.update",
      tenantId: actor.tenantId,
      targetType: "ClientVehicle",
      targetId: updated.id,
      before: before as unknown as object,
      after: updated as unknown as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { vehicle: updated };
  },
});

/** Delete a vehicle, or switch it off when it has fills on record. */
export const DELETE = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key },
  handler: async ({ actor, params, meta }) => {
    const outcome = await clientsRepo(tenantScope()).removeVehicle(params.id, params.vehicleId);
    if (outcome === "deactivated") return { success: true, deactivated: true };
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "client.vehicle.delete",
      tenantId: actor.tenantId,
      targetType: "ClientVehicle",
      targetId: params.vehicleId,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { success: true };
  },
});
