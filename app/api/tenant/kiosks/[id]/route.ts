import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { assertKioskInScope, kioskDetail, retireKiosk } from "@/lib/auth/kiosk";

/** ID-004: one kiosk for the management screen: who has a PIN on it, who is locked out, who could get one. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATION_USERS_READ.key, module: "STATION" },
  handler: async ({ actor, params }) => kioskDetail(actor.tenantId, params.id, actor.organizationId),
});

/** ID-004: retire a kiosk (lost or replaced phone). Its key stops working and everyone on it is signed out. */
export const DELETE = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATION_USERS_WRITE.key, module: "STATION" },
  idempotent: false,
  handler: async ({ actor, params, meta }) => {
    const kiosk = await assertKioskInScope(actor.tenantId, params.id, actor.organizationId);
    await retireKiosk(kiosk.id);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "kiosk.retire", targetType: "Device", targetId: kiosk.id, ip: meta.ip, userAgent: meta.userAgent });
    return { retired: true };
  },
});
