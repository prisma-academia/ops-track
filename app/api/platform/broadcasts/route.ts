import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { CampaignInput, createCampaign, listCampaigns } from "@/lib/comms/broadcasts";

/** CON-006: broadcasts, newest first, with sent / failed totals. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async () => ({ campaigns: await listCampaigns() }),
});

/** CON-006: start a broadcast as a draft (nothing is sent until it is scheduled). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: CampaignInput,
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const campaign = await createCampaign(body, actor.userId);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "broadcast.create", targetType: "CommsCampaign", targetId: campaign.id, after: { name: campaign.name, templateKey: campaign.templateKey, channels: campaign.channels, audience: body.audience }, ip: meta.ip, userAgent: meta.userAgent });
    return { campaign };
  },
});
