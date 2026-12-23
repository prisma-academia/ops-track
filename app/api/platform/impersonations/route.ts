import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { ImpersonationQuery, StartImpersonation, listImpersonations, notifyImpersonationStart, startImpersonation } from "@/lib/platform/impersonation";
import { logger } from "@/lib/logger";

/** CON-012: who viewed which workspace, when and why. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  query: ImpersonationQuery,
  handler: async ({ query }) => listImpersonations(query),
});

/** Records the start of a support "view as" session (reason required, 30 minutes at most). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: StartImpersonation,
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const row = await startImpersonation(actor.userId, body, meta);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "impersonation.start", tenantId: row.tenantId, targetType: "ImpersonationLog", targetId: row.id, after: { targetUserId: row.targetUserId, reason: row.reason, readOnly: row.readOnly, expiresAt: row.expiresAt }, ip: meta.ip, userAgent: meta.userAgent });
    // CON-012: tell the workspace owners (never blocks the session; failures are logged).
    const notice = await notifyImpersonationStart(row).catch((err) => {
      logger.warn({ err, impersonationId: row.id }, "impersonation notice failed");
      return { notified: 0 };
    });
    return { ...row, ownersNotified: notice.notified };
  },
});
