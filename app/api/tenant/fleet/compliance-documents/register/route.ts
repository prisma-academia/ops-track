import { PERMISSIONS } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { complianceRegister } from "@/lib/fleet/compliance-register";

/** FLT-007 follow-up: every active truck's and driver's documents, and what needs attention (expired, expiring, not recorded). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRUCKS_READ.key, module: "FLEET" },
  handler: async ({ actor }) => complianceRegister(actor.tenantId, { trucks: true, drivers: hasPermission(actor, PERMISSIONS.TENANT_FLEET_DRIVERS_READ.key) }),
});
