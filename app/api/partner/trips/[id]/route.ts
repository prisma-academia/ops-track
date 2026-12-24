import { defineRoute } from "@/lib/api/define-route";
import { portalTrip } from "@/lib/fleet/transporter-portal/portal";

/** FLT-012 follow-up: one of the transporter's trips with its timeline, check-ins, drops, proofs of delivery, incidents and settlement. */
export const GET = defineRoute({
  auth: { kind: "transporter" },
  handler: async ({ actor, params }) => ({ trip: await portalTrip(actor, params.id) }),
});
