import { PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { audit } from "@/lib/auth/audit";
import { DomainError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/define-route";
import { ComplianceSettingsSchema, complianceSettingsView, setComplianceSettings } from "@/lib/platform/settings-compliance";

export const dynamic = "force-dynamic";

/** Compliance settings: retention, hard delete, DSR erase, legal grace, link lifetime, NRS e-invoicing mode, bank match threshold. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  handler: async () => complianceSettingsView(),
});

/** Owners only, with a fresh two-step code; audited with before and after (no four-eyes, by decision). */
export const PUT = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: ComplianceSettingsSchema,
  handler: async ({ actor, body, meta }) => {
    if (!actor.isSuperAdmin) throw new DomainError(403, "owner_only", "Only an owner can change compliance settings.");
    await requirePlatformStepUp(actor.userId); // ID-005
    const { before, after } = await setComplianceSettings(body, actor.userId);
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: "platform_settings.compliance",
      tenantId: null,
      targetType: "PlatformSetting",
      targetId: "compliance.settings",
      before,
      after,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return after;
  },
});
