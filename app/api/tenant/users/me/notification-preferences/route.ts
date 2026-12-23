import { defineRoute } from "@/lib/api/define-route";
import { tenantScope, tenantUsersRepo } from "@/lib/db/repositories";
import { NotificationPrefs, readPrefs } from "@/lib/notifications/preferences";

/** NOT-003: the signed-in user's own notification preferences. */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  handler: async ({ actor }) => readPrefs(await tenantUsersRepo(tenantScope()).notificationPrefs(actor.userId)),
});

export const PUT = defineRoute({
  auth: { kind: "tenant" },
  body: NotificationPrefs,
  handler: async ({ actor, body }) => {
    await tenantUsersRepo(tenantScope()).setNotificationPrefs(actor.userId, body);
    return body;
  },
});
