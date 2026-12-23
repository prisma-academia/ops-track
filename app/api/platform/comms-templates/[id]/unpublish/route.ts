import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { LocaleSchema, unpublishLocale } from "@/lib/comms/templates";

/** CON-007: stop using the template in a language; messages fall back to English, then the built-in text. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: z.object({ locale: LocaleSchema }),
  handler: async ({ actor, body, params, meta }) => {
    const r = await unpublishLocale(params.id, body.locale);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "comms_template.unpublish", targetType: "CommsTemplate", targetId: params.id, after: { locale: body.locale }, ip: meta.ip, userAgent: meta.userAgent });
    return r;
  },
});
