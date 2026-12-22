import { z } from "zod";
import { requireTenantActor } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { registerPushToken, unregisterPushToken } from "@/lib/notifications/push-tokens";

const Body = z.object({
  token: z.string().min(1).max(256),
});

/** Register this device for push (NOT-002: one user per device, max 10 devices). */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor();
    const body = Body.parse(await request.json());
    const meta = requestMeta(request);

    const changed = await registerPushToken(actor.userId, body.token);
    if (changed) {
      await audit({
        actorType: "TENANT_USER",
        actorId: actor.userId,
        action: "user.push_token_added",
        tenantId: actor.tenantId,
        targetType: "TenantUser",
        targetId: actor.userId,
        // Do not store the token itself in the audit trail.
        after: { tokenSuffix: body.token.slice(-6) } as object,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    }
    return ok({ success: true });
  } catch (e) {
    return handleError(e);
  }
}

/** Unregister this device (call before logout). */
export async function DELETE(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor();
    const body = Body.parse(await request.json());
    await unregisterPushToken(actor.userId, body.token);
    return ok({ success: true });
  } catch (e) {
    return handleError(e);
  }
}
