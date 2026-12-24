import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { TestSendInput, testSendCampaign } from "@/lib/comms/broadcasts";

/** CON-006: send the English words once to you (e-mail) or to a phone (WhatsApp). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: TestSendInput,
  rateLimit: { name: "broadcast-test", limit: 20, windowSeconds: 60 * 60 },
  handler: async ({ actor, body, params, meta }) => {
    const me = await prisma.platformUser.findUnique({ where: { id: actor.userId }, select: { email: true, firstName: true, lastName: true } });
    if (!me) throw new DomainError(404, "not_found", "Staff account not found.");
    const result = await testSendCampaign(params.id, body, me);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "broadcast.test_send", targetType: "CommsCampaign", targetId: params.id, after: { channels: result.results.map((r) => ({ channel: r.channel, ok: r.ok })) }, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
