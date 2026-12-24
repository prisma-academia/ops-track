import { prisma } from "@/lib/db/client";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { revokeDevice } from "@/lib/auth/devices";

/** ID-003: sign a device out (yours, or, for the owner, any staff member's in this business). */
export const DELETE = defineRoute({
  auth: { kind: "tenant" },
  idempotent: false,
  handler: async ({ actor, params, meta }) => {
    const device = await prisma.device.findFirst({ where: { id: params.id, userType: "TENANT", tenantId: actor.tenantId }, select: { id: true, userId: true, name: true, revokedAt: true } });
    if (!device || (device.userId !== actor.userId && !actor.isOwner)) throw new DomainError(404, "not_found", "Device not found.");
    if (!device.revokedAt) await revokeDevice(device.id);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "auth.device_revoked", targetType: "Device", targetId: device.id, after: { userId: device.userId, name: device.name }, ip: meta.ip, userAgent: meta.userAgent });
    return { revoked: true };
  },
});
