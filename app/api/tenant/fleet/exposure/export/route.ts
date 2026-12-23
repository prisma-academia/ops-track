import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { depotExposure } from "@/lib/fleet/depot-exposure";
import { exposureCsv } from "@/lib/fleet/exposure-export";
import { csvFilename } from "@/lib/format/csv";

/** FLT-008 follow-up: the depot stock & exposure report as CSV (orders, credits due, product on trucks). Audited. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_REPORTS_READ.key, module: "FLEET" },
  handler: async ({ actor, meta }) => {
    const x = await depotExposure(actor.tenantId);
    await audit({ module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, action: "fleet_exposure.export", tenantId: actor.tenantId, targetType: "Report", after: { orders: x.orders.length, transit: x.transit.length }, ip: meta.ip, userAgent: meta.userAgent });
    return new Response(exposureCsv(x), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${csvFilename("depot-exposure")}"`, "cache-control": "no-store" } });
  },
});
