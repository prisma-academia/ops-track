import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { driverCashStatement } from "@/lib/fleet/driver-cash";

/** FLT-010 follow-up: a driver's trip cash across trips (advanced, spent, balance, how each trip was settled) and the open balance. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRANSPORTS_READ.key, module: "FLEET" },
  handler: async ({ actor, params }) => driverCashStatement(actor.tenantId, params.id),
});
