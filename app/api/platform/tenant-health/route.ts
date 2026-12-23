import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { loadTenantHealthTable } from "@/lib/platform/tenant-health";

/** PLAT-001 (US-1.3): health and usage of every live workspace, for the console table. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async () => ({ rows: await loadTenantHealthTable(), generatedAt: new Date().toISOString() }),
});
