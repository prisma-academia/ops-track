import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { NewTemplateInput, createTemplate, ensureSystemTemplates, listTemplates } from "@/lib/comms/templates";

/** CON-007: message templates, with which version is live per language. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async () => {
    await ensureSystemTemplates();
    return { templates: await listTemplates() };
  },
});

/** CON-007: add a template (e.g. for broadcasts). Built-in ones are created by the code that uses them. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: NewTemplateInput,
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const template = await createTemplate(body, actor.userId);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "comms_template.create", targetType: "CommsTemplate", targetId: template.id, after: { key: template.key, channel: template.channel }, ip: meta.ip, userAgent: meta.userAgent });
    return { template };
  },
});
