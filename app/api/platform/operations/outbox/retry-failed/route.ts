import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { audit } from "@/lib/auth/audit";
import { retryAllFailed } from "@/lib/ops/outbox";
import { drainSoon } from "@/lib/outbox/run";

/** CON-011: retry every failed queue item (or every one of a type) now. Bulk, so it needs step-up. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: z.object({ type: z.string().trim().min(1).max(100).nullable().default(null) }),
  response: z.object({ requeued: z.number(), retryNow: z.number() }),
  handler: async ({ actor, body, meta }) => {
    await requirePlatformStepUp(actor.userId);
    const r = await retryAllFailed({ type: body.type });
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "ops.outbox.retry_all", targetType: "OutboxEvent", targetId: body.type ?? null, after: { type: body.type, ...r }, ip: meta.ip, userAgent: meta.userAgent });
    drainSoon();
    return r;
  },
});
