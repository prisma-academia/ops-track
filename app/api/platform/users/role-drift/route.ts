import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { consoleRoleDrift } from "@/lib/auth/console-role-drift";

/** ID-007 (US-2.6): console staff whose permissions differ from the role or template they were given. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_USERS_READ.key },
  handler: async () => consoleRoleDrift(),
});
