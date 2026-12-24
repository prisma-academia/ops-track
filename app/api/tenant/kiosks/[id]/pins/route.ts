import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { removeKioskPin, setKioskPin } from "@/lib/auth/kiosk";

/** ID-004: set a staff member's PIN on this kiosk (managers), or your own. The PIN is never stored or shown back. */
export const PUT = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  body: z.object({ userId: z.string(), pin: z.string() }),
  handler: async ({ actor, params, body, meta }) => {
    if (body.userId !== actor.userId && !hasPermission(actor, PERMISSIONS.TENANT_STATION_USERS_WRITE.key)) throw new DomainError(403, "forbidden", "Only a manager can set someone else's PIN.");
    await setKioskPin({ tenantId: actor.tenantId, deviceId: params.id, userId: body.userId, pin: body.pin, setById: actor.userId, organizationId: body.userId === actor.userId ? null : actor.organizationId });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "kiosk.pin_set", targetType: "Device", targetId: params.id, after: { userId: body.userId }, ip: meta.ip, userAgent: meta.userAgent });
    return { set: true };
  },
});

/** ID-004: take a staff member's PIN off this kiosk (managers). They are signed out of it if they are on it. */
export const DELETE = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATION_USERS_WRITE.key, module: "STATION" },
  idempotent: false,
  query: z.object({ userId: z.string().min(1).max(100) }),
  handler: async ({ actor, params, query, meta }) => {
    const result = await removeKioskPin({ tenantId: actor.tenantId, deviceId: params.id, userId: query.userId, organizationId: actor.organizationId });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "kiosk.pin_removed", targetType: "Device", targetId: params.id, after: { userId: query.userId }, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
