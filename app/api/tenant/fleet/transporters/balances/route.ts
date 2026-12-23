import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { transporterAgeing } from "@/lib/fleet/transporter-ageing";

/** FLT-005 follow-up: every transporter's balance (approved settlements − payments) aged by approval date, both ways. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_PAYMENTS_READ.key, module: "FLEET" },
  handler: async ({ actor }) => transporterAgeing(actor.tenantId),
});
