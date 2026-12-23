import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { TemplateUpdateInput, getTemplate, updateTemplate } from "@/lib/comms/templates";

/** CON-007: a template with every version, per language. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async ({ params }) => ({ template: await getTemplate(params.id) }),
});

/** CON-007: rename a template or change its variables (custom templates only). */
export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: TemplateUpdateInput,
  handler: async ({ actor, body, params, meta }) => {
    const template = await updateTemplate(params.id, body);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "comms_template.update", targetType: "CommsTemplate", targetId: params.id, after: body as object, ip: meta.ip, userAgent: meta.userAgent });
    return { template };
  },
});
