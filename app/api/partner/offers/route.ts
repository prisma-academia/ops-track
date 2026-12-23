import { defineRoute } from "@/lib/api/define-route";
import { portalOffers } from "@/lib/fleet/transporter-portal/portal";

/** FLT-012: trip offers waiting for an answer, and those answered in the last 30 days. */
export const GET = defineRoute({
  auth: { kind: "transporter" },
  handler: async ({ actor }) => portalOffers(actor),
});
