import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { audit } from "@/lib/auth/audit";
import { DomainError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/define-route";
import { setDriverPin } from "@/lib/commercial/fuel-authorisation";

/** COM-002: set or change a driver's pump PIN. Once set, the driver must give it to fuel. */
export const POST = defineRoute({
  auth: { kind: "client", can: "fleet" },
  body: z.object({ pin: z.string() }),
  idempotent: false, // a PIN must never sit in the replay store
  handler: async ({ actor, body, params, meta }) => {
    const driver = await prisma.clientDriver.findFirst({ where: { id: params.id, clientId: actor.clientId, tenantId: actor.tenantId, isActive: true }, select: { id: true } });
    if (!driver) throw new DomainError(404, "not_found", "Driver not found.");
    await setDriverPin(driver.id, body.pin);
    await audit({ actorType: "CLIENT", actorId: actor.clientId, tenantId: actor.tenantId, action: "client.driver_pin_set", targetType: "ClientDriver", targetId: params.id, ip: meta.ip, userAgent: meta.userAgent });
    return { success: true };
  },
});
