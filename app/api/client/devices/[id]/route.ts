import { prisma } from "@/lib/db/client";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { revokeDevice } from "@/lib/auth/devices";

/** ID-003: sign one of your devices out. */
export const DELETE = defineRoute({
  auth: { kind: "client" },
  idempotent: false,
  handler: async ({ actor, params, meta }) => {
    const device = await prisma.device.findFirst({ where: { id: params.id, userType: "CLIENT", userId: actor.clientId }, select: { id: true, revokedAt: true } });
    if (!device) throw new DomainError(404, "not_found", "Device not found.");
    if (!device.revokedAt) await revokeDevice(device.id);
    await audit({ actorType: "CLIENT", actorId: actor.clientId, tenantId: actor.tenantId, action: "auth.device_revoked", targetType: "Device", targetId: device.id, ip: meta.ip, userAgent: meta.userAgent });
    return { revoked: true };
  },
});
