import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { depotExposure } from "@/lib/fleet/depot-exposure";

/** FLT-008: product paid for or ordered but not lifted (aged), supplier credit notes and stock in transit, with the ledger balances beside them. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_REPORTS_READ.key, module: "FLEET" },
  handler: async ({ actor }) => ({ exposure: await depotExposure(actor.tenantId) }),
});
