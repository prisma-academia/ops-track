import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { lintVersion, publishVersion } from "@/lib/comms/templates";

/** CON-007: make a version live for its language (a draft, or an earlier version to go back to it). Refused while the lint has errors. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  handler: async ({ actor, params, meta }) => {
    const { version } = await lintVersion(params.versionId);
    if (version.templateId !== params.id) throw new DomainError(404, "not_found", "Template version not found.");
    const { live, previous } = await publishVersion(params.versionId, actor.userId);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "comms_template.publish", targetType: "CommsTemplateVersion", targetId: live.id, before: previous ? { version: previous.version } : undefined, after: { templateId: params.id, locale: live.locale, version: live.version }, ip: meta.ip, userAgent: meta.userAgent });
    return { live };
  },
});
