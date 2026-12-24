import { defineRoute } from "@/lib/api/define-route";
import { portalFleet } from "@/lib/fleet/transporter-portal/portal";

/** FLT-012: the transporter's trucks and drivers with document status and whether each can be dispatched. */
export const GET = defineRoute({
  auth: { kind: "transporter" },
  handler: async ({ actor }) => portalFleet(actor),
});
