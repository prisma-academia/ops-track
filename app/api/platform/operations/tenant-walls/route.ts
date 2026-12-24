import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { tenantWallStatus } from "@/lib/db/tenant-walls";

export const dynamic = "force-dynamic";

/**
 * ARCH-012: what the database enforces of the tenant walls: row level
 * security per pilot table, the composite tenant FKs (validated or still NOT
 * VALID), and whether the runtime role is subject to the policies at all.
 */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  handler: async () => tenantWallStatus(),
});
