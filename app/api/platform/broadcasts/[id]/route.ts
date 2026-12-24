import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { prisma } from "@/lib/db/client";
import { CampaignInput, getCampaign, updateCampaign } from "@/lib/comms/broadcasts";

/** CON-006: a broadcast with its delivery stats per channel and the reasons messages failed or were skipped. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async ({ params }) => getCampaign(params.id),
});

/** CON-006: change a draft. */
export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: CampaignInput,
  handler: async ({ actor, body, params, meta }) => {
    const before = await prisma.commsCampaign.findUnique({ where: { id: params.id }, select: { name: true, templateKey: true, channels: true, audience: true } });
    const campaign = await updateCampaign(params.id, body);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "broadcast.update", targetType: "CommsCampaign", targetId: params.id, before: before ?? undefined, after: { name: body.name, templateKey: body.templateKey, channels: body.channels, audience: body.audience }, ip: meta.ip, userAgent: meta.userAgent });
    return { campaign };
  },
});
