import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { currentPlatformSessionId, failedSignIns, lockedAccounts, staffSessions } from "@/lib/platform/sign-in-security";

/** CON-012: failed sign-ins, accounts locked out now, and live console staff sessions. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  query: z.object({ hours: z.coerce.number().int().min(1).max(720).default(24) }),
  handler: async ({ query }) => {
    const current = await currentPlatformSessionId();
    const [failed, locked, sessions] = await Promise.all([failedSignIns({ hours: query.hours }), lockedAccounts(), staffSessions(current)]);
    return { failed, locked, sessions };
  },
});
