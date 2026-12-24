import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { CreateLink, createDriverLink, driverActivity, revokeDriverLinks } from "@/lib/fleet/driver-trip";

/** FLT-011: the trip's live driver link, the driver's check-ins and proofs of delivery. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRANSPORTS_READ.key, module: "FLEET" },
  handler: async ({ actor, params }) => ({ activity: await driverActivity(actor.tenantId, (params as { id: string }).id) }),
});

/** FLT-011: a new trip link for the driver (older links stop working), sent on WhatsApp when asked and possible. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, module: "FLEET" },
  body: CreateLink,
  status: 201,
  rateLimit: { name: "driver-link-create", limit: 30, windowSeconds: 15 * 60 },
  handler: async ({ actor, body, params, meta }) => {
    const id = (params as { id: string }).id;
    const out = await createDriverLink(actor, id, { send: body.send });
    await audit({
      module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "driver_link.create",
      targetType: "DriverTripLink", targetId: out.link.id, after: { transportId: id, sent: out.sent.ok, expiresAt: out.link.expiresAt }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return out;
  },
});

/** FLT-011: stop every link for this trip from working. */
export const DELETE = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, module: "FLEET" },
  handler: async ({ actor, params, meta }) => {
    const id = (params as { id: string }).id;
    const revoked = await revokeDriverLinks(actor, id);
    await audit({ module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "driver_link.revoke", targetType: "Transport", targetId: id, after: { revoked }, ip: meta.ip, userAgent: meta.userAgent });
    return { revoked };
  },
});
