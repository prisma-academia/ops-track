import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { DomainError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/define-route";
import { RetentionPolicySchema, getRetentionPolicy, setRetentionPolicy } from "@/lib/platform/dsr-retention-policy";
import { hardDeleteEnabled } from "@/lib/tenant/deletion";

export const dynamic = "force-dynamic";

/** Q4 / Q13: what is kept after erasure and workspace deletion, and whether hard delete is on in this environment. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  handler: async () => ({ ...(await getRetentionPolicy()), hardDeleteEnabled: await hardDeleteEnabled() }),
});

/** Q4: keep the buyer's name and TIN on invoices kept after deletion (owners only, fresh two-step check, reason required to switch on). */
export const PUT = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: RetentionPolicySchema,
  handler: async ({ actor, body, meta }) => {
    if (!actor.isSuperAdmin) throw new DomainError(403, "owner_only", "Only an owner can change what is kept after deletion.");
    await requirePlatformStepUp(actor.userId); // ID-005
    const { before, after } = await setRetentionPolicy(body, actor.userId);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "platform_settings.retention_policy", tenantId: null, targetType: "PlatformSetting", targetId: "privacy.retention", before, after, ip: meta.ip, userAgent: meta.userAgent });
    return { ...after, hardDeleteEnabled: await hardDeleteEnabled() };
  },
});
