import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { inTenantTransaction, stationAssetsRepo, tenantScope } from "@/lib/db/repositories";

const optionalReading = z.preprocess((value) => {
  if (value === "" || value === undefined) return undefined;
  if (value === null) return null;
  return Number(value);
}, z.number().nullable().optional());

const optionalWaterLevel = z.preprocess((value) => {
  if (value === "" || value === undefined) return undefined;
  if (value === null) return null;
  return Number(value);
}, z.number().nonnegative().nullable().optional());

const optionalCurrentLiters = z.preprocess((value) => {
  if (value === "" || value === undefined) return undefined;
  if (value === null) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}, z.number().nonnegative().optional());

const UpdateTankSchema = z.object({
  name: z.string().min(1).max(50).optional(),
  productType: z.enum(["PMS", "AGO", "DPK", "LPG"]).optional(),
  capacity: z.coerce.number().positive().optional(),
  currentLiters: optionalCurrentLiters,
  waterLevel: optionalWaterLevel,
  temperature: optionalReading,
});

/** Edit a tank. Product and stock are locked once the tank has pumps, dippings or movements. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", module: "STATION", anyOf: [PERMISSIONS.TENANT_TANKS_WRITE.key, PERMISSIONS.TENANT_STATIONS_WRITE.key], forbiddenMessage: "You do not have permission to modify tanks." },
  body: UpdateTankSchema,
  handler: async ({ actor, body, params, meta }) => {
    const { id: stationId, tankId } = params;
    const existing = await stationAssetsRepo(tenantScope()).tankForEdit(stationId, tankId);

    const hasRecords =
      existing._count.dippings > 0 ||
      existing._count.waybillDippings > 0 ||
      existing._count.pumps > 0 ||
      existing._count.stockMovements > 1 ||
      existing.stockMovements.length > 0;

    if (hasRecords) {
      if (body.productType !== undefined && body.productType !== existing.productType) {
        throw new DomainError(400, "product_type_locked", "Cannot change product type because this tank has existing records (pumps, dippings, or stock movements).");
      }
      if (body.currentLiters !== undefined && body.currentLiters !== Number(existing.currentLiters)) {
        throw new DomainError(400, "current_liters_locked", "Current stock cannot be manually adjusted on a tank with active records. Stock is updated through dippings and deliveries.");
      }
    }

    const effectiveCapacity = body.capacity ?? Number(existing.capacity);
    if (effectiveCapacity < Number(existing.currentLiters)) {
      throw new DomainError(400, "invalid_capacity", "Capacity cannot be less than current stock.");
    }
    if (body.currentLiters !== undefined && body.currentLiters > effectiveCapacity) {
      throw new DomainError(400, "invalid_capacity", "Tank stock cannot exceed capacity.");
    }

    const tank = await inTenantTransaction((scope) => stationAssetsRepo(scope).updateTank(tankId, Number(existing.currentLiters), body, actor.userId));

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "tank.update",
      tenantId: actor.tenantId,
      targetType: "Tank",
      targetId: tank.id,
      before: { name: existing.name, capacity: existing.capacity, currentLiters: existing.currentLiters, waterLevel: existing.waterLevel, temperature: existing.temperature } as object,
      after: { name: tank.name, capacity: tank.capacity, currentLiters: tank.currentLiters, waterLevel: tank.waterLevel, temperature: tank.temperature } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { tank };
  },
});
