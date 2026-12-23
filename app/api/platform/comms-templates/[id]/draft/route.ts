import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DraftInput, lintVersion, saveDraft } from "@/lib/comms/templates";

/** CON-007: save the draft for a language (starts a new version after the latest). Returns the lint. */
export const PUT = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: DraftInput,
  handler: async ({ actor, body, params, meta }) => {
    const draft = await saveDraft(params.id, body, actor.userId);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "comms_template.draft_save", targetType: "CommsTemplateVersion", targetId: draft.id, after: { templateId: params.id, locale: draft.locale, version: draft.version }, ip: meta.ip, userAgent: meta.userAgent });
    const { issues } = await lintVersion(draft.id);
    return { draft, issues };
  },
});
