import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { currentPlatformSessionId, listStaffSessions } from "@/lib/platform/staff-sessions";

/** CON-001: live console sessions (who, from where, last seen). Session ids never leave the server. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_USERS_READ.key },
  handler: async () => ({ sessions: await listStaffSessions(await currentPlatformSessionId()) }),
});
