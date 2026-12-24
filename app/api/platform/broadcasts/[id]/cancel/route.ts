import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { cancelCampaign } from "@/lib/comms/broadcasts";

/** CON-006: stop a draft, scheduled or sending broadcast. What was already sent stays sent. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  handler: async ({ actor, params, meta }) => {
    const result = await cancelCampaign(params.id);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "broadcast.cancel", targetType: "CommsCampaign", targetId: params.id, after: result, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
