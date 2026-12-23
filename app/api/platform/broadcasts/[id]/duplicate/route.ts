import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { duplicateCampaign } from "@/lib/comms/broadcasts";

/** CON-006: copy a broadcast into a new draft (to resend it or fix a cancelled one). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  status: 201,
  handler: async ({ actor, params, meta }) => {
    const campaign = await duplicateCampaign(params.id, actor.userId);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "broadcast.duplicate", targetType: "CommsCampaign", targetId: campaign.id, after: { from: params.id }, ip: meta.ip, userAgent: meta.userAgent });
    return { campaign };
  },
});
