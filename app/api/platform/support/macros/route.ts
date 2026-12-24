import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { MacroInput, createMacro, listMacros } from "@/lib/support/desk";

/** CON-009: canned replies ({{name}}, {{number}} and {{workspace}} are filled in when sent). */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  query: z.object({ all: z.enum(["1", "true"]).optional() }),
  handler: async ({ query }) => ({ macros: await listMacros(!!query.all) }),
});

export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: MacroInput,
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const macro = await createMacro(actor.userId, body);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "support.macro.create", targetType: "SupportMacro", targetId: macro.id, after: { name: macro.name, setStatus: macro.setStatus }, ip: meta.ip, userAgent: meta.userAgent });
    return { macro };
  },
});
