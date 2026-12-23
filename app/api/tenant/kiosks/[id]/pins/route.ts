import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { setKioskPin } from "@/lib/auth/kiosk";

/** ID-004: set a staff member's PIN on this kiosk (managers), or your own. The PIN is never stored or shown back. */
export const PUT = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  body: z.object({ userId: z.string(), pin: z.string() }),
  handler: async ({ actor, params, body, meta }) => {
    if (body.userId !== actor.userId && !hasPermission(actor, PERMISSIONS.TENANT_STATION_USERS_WRITE.key)) throw new DomainError(403, "forbidden", "Only a manager can set someone else's PIN.");
    await setKioskPin({ tenantId: actor.tenantId, deviceId: params.id, userId: body.userId, pin: body.pin, setById: actor.userId });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "kiosk.pin_set", targetType: "Device", targetId: params.id, after: { userId: body.userId }, ip: meta.ip, userAgent: meta.userAgent });
    return { set: true };
  },
});
