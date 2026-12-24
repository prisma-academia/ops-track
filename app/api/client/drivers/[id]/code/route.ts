import { ok } from "@/lib/api/respond";
import { defineRoute } from "@/lib/api/define-route";
import { currentDriverCode } from "@/lib/commercial/fuel-authorisation";
import { clientPortalRepo, tenantScope } from "@/lib/db/repositories";

/**
 * COM-002: the driver's current pump code (shown as a QR or 6 digits on the
 * client's phone). It changes every 30 seconds and works once.
 */
export const GET = defineRoute({
  auth: { kind: "client", can: "fleet" },
  handler: async ({ actor, params }) => {
    const driver = await clientPortalRepo(tenantScope(), actor.clientId).requireActiveDriver(params.id);
    const res = ok(await currentDriverCode(driver.id));
    res.headers.set("cache-control", "no-store");
    return res;
  },
});
