import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { CONSOLE_BULK_REAPPLY_MAX, reapplyConsoleRoles } from "@/lib/auth/console-role-drift";

const Keys = z.array(z.string().min(1).max(120)).max(500);

/**
 * ID-007 follow-up: re-apply the recorded template or named role preset to
 * several console staff. Each item carries the difference shown; changed ones
 * are refused one by one (role_drift_changed). Fresh code (ID-005).
 */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_USERS_WRITE.key },
  body: z.object({
    items: z.array(z.object({ userId: z.string().min(1).max(100), expect: z.object({ added: Keys, missing: Keys }) })).min(1).max(CONSOLE_BULK_REAPPLY_MAX),
  }),
  handler: async ({ actor, body, meta }) => {
    await requirePlatformStepUp(actor.userId);
    return reapplyConsoleRoles({ actor, items: body.items, meta });
  },
});
