import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { MacroInput, updateMacro } from "@/lib/support/desk";

/** CON-009: change a macro, or switch it off (active: false). Macros are never deleted. */
export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: MacroInput.partial(),
  handler: async ({ actor, params, body, meta }) => {
    const macro = await updateMacro(params.id, body);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "support.macro.update", targetType: "SupportMacro", targetId: macro.id, after: { name: macro.name, setStatus: macro.setStatus, active: macro.active }, ip: meta.ip, userAgent: meta.userAgent });
    return { macro };
  },
});
