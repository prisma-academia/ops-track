import { prisma } from "@/lib/db/client";
import { ok } from "@/lib/api/respond";
import { DomainError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/define-route";
import { currentDriverCode } from "@/lib/commercial/fuel-authorisation";

/**
 * COM-002: the driver's current pump code (shown as a QR or 6 digits on the
 * client's phone). It changes every 30 seconds and works once.
 */
export const GET = defineRoute({
  auth: { kind: "client", can: "fleet" },
  handler: async ({ actor, params }) => {
    const driver = await prisma.clientDriver.findFirst({ where: { id: params.id, clientId: actor.clientId, tenantId: actor.tenantId, isActive: true }, select: { id: true } });
    if (!driver) throw new DomainError(404, "not_found", "Driver not found.");
    const res = ok(await currentDriverCode(driver.id));
    res.headers.set("cache-control", "no-store");
    return res;
  },
});
