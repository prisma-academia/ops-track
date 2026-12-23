import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { ScheduleInput, scheduleCampaign } from "@/lib/comms/broadcasts";

/** CON-006: freeze a draft and send it at a time (or within a minute). Messages reach customers, so a fresh second step is required. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: ScheduleInput,
  handler: async ({ actor, body, params, meta }) => {
    await requirePlatformStepUp(actor.userId);
    const campaign = await scheduleCampaign(params.id, body.scheduledAt);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "broadcast.schedule", targetType: "CommsCampaign", targetId: params.id, after: { scheduledAt: campaign.scheduledAt, channels: campaign.channels, audience: campaign.audience }, ip: meta.ip, userAgent: meta.userAgent });
    return { campaign };
  },
});
