import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { loadTenant360 } from "@/lib/platform/tenant-360";

export const dynamic = "force-dynamic";

/** CON-003: tenant 360° (lifecycle, approvals, billing, usage, health, history). */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async ({ params }) => loadTenant360(params.id),
});
