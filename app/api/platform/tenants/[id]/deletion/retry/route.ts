import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { retryDeletion } from "@/lib/tenant/deletion";

/** TEN-004: let the deletion job try a failed workspace deletion again (after the cause is fixed; reason audited). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: z.object({ reason: z.string().trim().min(5).max(500) }),
  handler: async ({ actor, params, body, meta }) => {
    const r = await retryDeletion(params.id);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: params.id, action: "tenant.deletion.retry", targetType: "TenantDeletion", targetId: params.id, after: { reason: body.reason }, ip: meta.ip, userAgent: meta.userAgent });
    return r;
  },
});
