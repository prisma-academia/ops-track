import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { declineOffer } from "@/lib/fleet/transporter-portal/portal";

/** FLT-012: decline a trip offer (optional reason); the dispatch team is told. */
export const POST = defineRoute({
  auth: { kind: "transporter", can: "offers" },
  body: z.object({ reason: z.string().trim().max(1000).nullish() }),
  handler: async ({ actor, body, params, meta }) => declineOffer(actor, params.id, body.reason, meta),
});
