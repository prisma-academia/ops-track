import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { defineRoute } from "@/lib/api/define-route";
import { clearFlag, setFlag } from "@/lib/ops/flags";
import { auditOps } from "@/lib/ops/audit";

const SetBody = z.object({
  /** Workspace id or slug; null = every workspace. */
  tenant: z.string().trim().min(1).max(64).nullable().default(null),
  /** CON-011: a plan code (every workspace on that plan); null = not plan-wide. */
  plan: z.string().trim().min(1).max(64).nullable().default(null),
  enabled: z.boolean(),
  message: z.string().max(500).nullable().optional(),
});
const ClearBody = z.object({ tenantId: z.string().min(1).max(64).nullable().default(null), plan: z.string().trim().min(1).max(64).nullable().default(null) });

/**
 * CON-011: set a feature flag, kill switch or global maintenance, for every
 * workspace (tenantId null), every workspace on a plan, or one. A change that
 * reaches more than one workspace needs a fresh second factor (step-up), like
 * other high-impact console actions.
 */
export const PUT = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: SetBody,
  handler: async ({ request, actor, params, body }) => {
    const key = params.key;
    if (!body.tenant) await requirePlatformStepUp(actor.userId);
    const { before, after } = await setFlag({ key, tenant: body.tenant, plan: body.plan, enabled: body.enabled, message: body.message, actorId: actor.userId });
    await auditOps(request, actor, "ops.flag.set", { type: "FeatureFlag", id: `${key}:${after.scope}`, tenantId: after.tenantId }, {
      before: before ? { enabled: before.enabled, message: before.message } : null,
      after: { enabled: after.enabled, message: after.message },
    });
    return { key, scope: after.scope, enabled: after.enabled, message: after.message };
  },
});

/** CON-011: remove a setting so the switch falls back to the global value or its default. */
export const DELETE = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: ClearBody,
  handler: async ({ request, actor, params, body }) => {
    const key = params.key;
    if (!body.tenantId) await requirePlatformStepUp(actor.userId);
    const { before } = await clearFlag(key, body.tenantId, body.plan);
    await auditOps(request, actor, "ops.flag.clear", { type: "FeatureFlag", id: `${key}:${before.scope}`, tenantId: body.tenantId }, {
      before: { enabled: before.enabled, message: before.message },
      after: null,
    });
    return { key, scope: before.scope, cleared: true };
  },
});
