import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { acceptOffer } from "@/lib/fleet/transporter-portal/portal";

/** FLT-012: accept a trip offer with one of the transporter's trucks and drivers; the trip is created through the dispatch checks. */
export const POST = defineRoute({
  auth: { kind: "transporter", can: "offers" },
  body: z.object({ truckId: z.string().min(1).max(64).nullish(), driverId: z.string().min(1).max(64).nullish() }),
  status: 201,
  handler: async ({ actor, body, params, meta }) => acceptOffer(actor, params.id, body, meta),
});
