import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { revokeManualSubscription } from "@/lib/platform/staff-admin";

const Body = z.object({
  action: z.enum(["revoke"]),
  revokedReason: z.string().max(500).optional(),
});

export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: Body,
  handler: async ({ actor, params, body, meta }) => {
    const id = params.id;
    const { sub, updated } = await revokeManualSubscription(id, actor.userId, body.revokedReason);
    await audit({
      actorType: "PLATFORM_USER", actorId: actor.userId,
      action: "tenant.subscription.revoke", tenantId: sub.tenantId,
      targetType: "TenantSubscription", targetId: id,
      before: { status: "ACTIVE" }, after: { status: "REVOKED", revokedReason: body.revokedReason },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return { subscription: updated };
  },
});
