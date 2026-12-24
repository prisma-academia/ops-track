import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { setDriverPin } from "@/lib/commercial/fuel-authorisation";
import { clientPortalRepo, tenantScope } from "@/lib/db/repositories";

/** COM-002: set or change a driver's pump PIN. Once set, the driver must give it to fuel. */
export const POST = defineRoute({
  auth: { kind: "client", can: "fleet" },
  body: z.object({ pin: z.string() }),
  idempotent: false, // a PIN must never sit in the replay store
  handler: async ({ actor, body, params, meta }) => {
    const driver = await clientPortalRepo(tenantScope(), actor.clientId).requireActiveDriver(params.id);
    await setDriverPin(driver.id, body.pin);
    await audit({ actorType: "CLIENT", actorId: actor.clientId, tenantId: actor.tenantId, action: "client.driver_pin_set", targetType: "ClientDriver", targetId: params.id, ip: meta.ip, userAgent: meta.userAgent });
    return { success: true };
  },
});
