import { z } from "zod";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { revokeAllSessionsForTenant } from "@/lib/auth/session";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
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
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_TENANTS_WRITE.key);
    const { id } = await ctx.params;
    const body = Body.parse(await request.json());
    const info = CONSOLE_ACTION_INFO[body.action];
    if (info.destructive) await requirePlatformStepUp(actor.userId); // ID-005

    const result = await runConsoleTenantAction({ tenantId: id, action: body.action, reason: body.reason, confirm: body.confirm, actorId: actor.userId });
    if (result.outcome === "done" && info.revokesSessions) await revokeAllSessionsForTenant(id);

    const meta = requestMeta(request);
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
    return ok(result);
  } catch (e) {
    return handleError(e);
  }
}
