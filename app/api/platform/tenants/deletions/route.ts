import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { listDeletions } from "@/lib/tenant/deletion";

/** TEN-004: workspaces waiting for deletion and the deletion job's runs (completed, failed, running). */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async () => listDeletions(),
});
