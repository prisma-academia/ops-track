import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { DISPENSE_AUTH, loadFill, fillPreview } from "@/lib/commercial/dispense";

/** COM-002 (US-11.3): server price, what's left today, the most that can be pumped, and whether approval or a PIN is needed. */
export const GET = defineRoute({
  auth: DISPENSE_AUTH,
  query: z.object({
    stationId: z.string().min(1), clientId: z.string().min(1), vehicleId: z.string().min(1), driverId: z.string().min(1),
    productType: z.enum(["PMS", "AGO", "DPK", "LPG"]), liters: z.coerce.number().positive().optional(),
  }),
  handler: async ({ actor, query }) => fillPreview(await loadFill({ tenantId: actor.tenantId, ...query }), query.liters),
});
