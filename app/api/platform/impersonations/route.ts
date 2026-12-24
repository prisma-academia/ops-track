import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { requirePlatformFreshCode } from "@/lib/auth/step-up";
import { defineRoute } from "@/lib/api/define-route";
import { ImpersonationQuery, StartImpersonation, assertEditSessionAllowed, listImpersonations, notifyImpersonationStart, startImpersonation } from "@/lib/platform/impersonation";
import { logger } from "@/lib/logger";

/** CON-012: who viewed which workspace, when and why. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  query: ImpersonationQuery,
  handler: async ({ query }) => listImpersonations(query),
});

/**
 * Records the start of a support "view as" session (reason required, 30 minutes at most).
 * Q32: view only by default; one that can make changes needs a super admin, a
 * fresh authenticator code and a named user to act as.
 */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: StartImpersonation,
  status: 201,
  handler: async ({ actor, body, meta }) => {
    if (!body.readOnly) {
      assertEditSessionAllowed(actor, body);
      await requirePlatformFreshCode(actor.userId);
    }
    const row = await startImpersonation(actor, body, meta);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: row.readOnly ? "impersonation.start" : "impersonation.start_edit", tenantId: row.tenantId, targetType: "ImpersonationLog", targetId: row.id, after: { targetUserId: row.targetUserId, reason: row.reason, readOnly: row.readOnly, expiresAt: row.expiresAt, ...(row.readOnly ? {} : { freshCode: true }) }, impersonationId: row.id, ip: meta.ip, userAgent: meta.userAgent });
    // CON-012: tell the workspace owners (never blocks the session; failures are logged).
    const notice = await notifyImpersonationStart(row).catch((err) => {
      logger.warn({ err, impersonationId: row.id }, "impersonation notice failed");
      return { notified: 0 };
    });
    return { ...row, ownersNotified: notice.notified };
  },
});
