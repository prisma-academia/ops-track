import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { revokeAllSessionsForTenant } from "@/lib/auth/session";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { CONSOLE_ACTION_INFO, CONSOLE_TENANT_ACTIONS, runConsoleTenantAction } from "@/lib/platform/tenant-actions";

export const dynamic = "force-dynamic";

const Body = z.object({
  action: z.enum(CONSOLE_TENANT_ACTIONS),
  reason: z.string().trim().min(1, "Give a reason for this change.").max(500),
  /** The workspace slug, typed by the user for destructive actions. */
  confirm: z.string().trim().max(100).optional(),
});

/**
 * CON-003: run a lifecycle action from the tenant 360 view. Every action needs
 * a reason; destructive ones (schedule deletion) need the slug typed, a fresh
 * two-step check, and create a four-eyes request instead of running.
 */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: Body,
  handler: async ({ actor, params, body, meta }) => {
    const id = params.id;
    const info = CONSOLE_ACTION_INFO[body.action];
    if (info.destructive) await requirePlatformStepUp(actor.userId); // ID-005

    const result = await runConsoleTenantAction({ tenantId: id, action: body.action, reason: body.reason, confirm: body.confirm, actorId: actor.userId });
    if (result.outcome === "done" && info.revokesSessions) await revokeAllSessionsForTenant(id);

    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: result.outcome === "done" ? `tenant.${body.action}` : `tenant.${body.action}.requested`,
      tenantId: id,
      targetType: result.outcome === "done" ? "Tenant" : "PlatformApproval",
      targetId: result.outcome === "done" ? id : result.approvalId,
      before: result.outcome === "done" ? result.before : undefined,
      after: result.outcome === "done" ? { ...result.after, reason: body.reason } : { reason: body.reason, expiresAt: result.expiresAt.toISOString() },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return result;
  },
});
