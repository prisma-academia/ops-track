import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { inTenantTransaction, stationAssetsRepo, tenantScope } from "@/lib/db/repositories";

const optionalReading = z.preprocess((value) => {
  if (value === "" || value === undefined || value === null) return null;
  return Number(value);
}, z.number().nullable());

const optionalWaterLevel = z.preprocess((value) => {
  if (value === "" || value === undefined || value === null) return null;
  return Number(value);
}, z.number().nonnegative().nullable());

const CreateTankSchema = z.object({
  name: z.string().min(1).max(50),
  productType: z.enum(["PMS", "AGO", "DPK", "LPG"]),
  capacity: z.coerce.number().positive(),
  currentLiters: z.coerce.number().nonnegative().optional().default(0),
  openingLiters: z.coerce.number().nonnegative().optional(),
  waterLevel: optionalWaterLevel.optional(),
  temperature: optionalReading.optional(),
});

/** The station's tanks, with pump and dipping counts. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ params }) => {
    const repo = stationAssetsRepo(tenantScope());
    await repo.requireStation(params.id);
    return repo.tanks(params.id);
  },
});

/** Add a tank; any opening stock is booked as an opening balance movement. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_WRITE.key, module: "STATION" },
  body: CreateTankSchema,
  handler: async ({ actor, body, params, meta }) => {
    const stationId = params.id;
    const initialLiters = body.openingLiters ?? body.currentLiters ?? 0;
    if (initialLiters > body.capacity) {
      throw new DomainError(400, "invalid_capacity", "Initial stock cannot exceed tank capacity.");
    }
    await stationAssetsRepo(tenantScope()).requireStation(stationId);
    const tank = await inTenantTransaction((scope) =>
      stationAssetsRepo(scope).createTank(stationId, { name: body.name, productType: body.productType, capacity: body.capacity, initialLiters, waterLevel: body.waterLevel, temperature: body.temperature }, actor.userId),
    );
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "tank.create",
      tenantId: actor.tenantId,
      targetType: "Tank",
      targetId: tank.id,
      after: { name: tank.name, productType: tank.productType, capacity: tank.capacity, currentLiters: tank.currentLiters } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { tank };
  },
});
