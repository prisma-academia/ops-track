import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { consoleHandOverCandidates, consoleOpenWorkFor } from "@/lib/auth/console-hand-over";
import { requirePlatformUser } from "@/lib/platform/staff-admin";

/** ID-006 follow-up: open support tickets and data requests a console staff member holds, and who can take them over. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_USERS_READ.key },
  handler: async ({ params }) => {
    const user = await requirePlatformUser(params.id);
    const [work, candidates] = await Promise.all([consoleOpenWorkFor(user.id), consoleHandOverCandidates(user.id)]);
    return { ...work, candidates };
  },
});
