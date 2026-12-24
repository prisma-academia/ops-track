import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { LocaleSchema, rollbackLocale } from "@/lib/comms/templates";

/** CON-007: put back the version that was live before the current one, for one language. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: z.object({ locale: LocaleSchema }),
  handler: async ({ actor, body, params, meta }) => {
    const { live, previous } = await rollbackLocale(params.id, body.locale, actor.userId);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "comms_template.rollback", targetType: "CommsTemplateVersion", targetId: live.id, before: previous ? { version: previous.version } : undefined, after: { templateId: params.id, locale: live.locale, version: live.version }, ip: meta.ip, userAgent: meta.userAgent });
    return { live };
  },
});
