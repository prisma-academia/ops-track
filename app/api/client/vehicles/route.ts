import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { clientPortalRepo, tenantScope } from "@/lib/db/repositories";

const CreateVehicleSchema = z.object({
  plateNumber: z.string().min(2).max(20).transform((v) => v.toUpperCase().trim()),
  makeModel: z.string().max(100).optional().nullable(),
  fuelType: z.enum(["PMS", "AGO", "DPK", "LPG"]),
  tankCapacity: z.number().positive().max(5000),
  dailyLimitLiters: z.number().positive().optional().nullable(),
});

/** The account's active vehicles. */
export const GET = defineRoute({
  auth: { kind: "client" },
  handler: async ({ actor }) => ({ vehicles: await clientPortalRepo(tenantScope(), actor.clientId).listActiveVehicles() }),
});

/** Add a vehicle (a removed one with the same plate comes back). */
export const POST = defineRoute({
  auth: { kind: "client", can: "fleet" },
  body: CreateVehicleSchema,
  handler: async ({ actor, body }) => ({ vehicle: await clientPortalRepo(tenantScope(), actor.clientId).addVehicle(body) }),
});
