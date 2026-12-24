import { defineRoute } from "@/lib/api/define-route";
import { portalOverview } from "@/lib/fleet/transporter-portal/portal";

/** FLT-012: the transporter's home figures (offers waiting, trips on the road, settlements, balance, blocked trucks). */
export const GET = defineRoute({
  auth: { kind: "transporter" },
  handler: async ({ actor }) => portalOverview(actor),
});
