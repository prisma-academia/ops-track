import { PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { defineRoute } from "@/lib/api/define-route";
import { parsePagination, buildPageMeta } from "@/lib/api/pagination";
import { listFleetDeliveryPayments } from "@/lib/fleet/ledger-lists";

/** Fleet ledger: client payments (optional customerId), newest first, cursor paged. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_LEDGER_READ.key, module: "FLEET" },
  handler: async ({ actor, request }) => {
    const url = new URL(request.url);
    const { cursor, take } = parsePagination(url.searchParams);
    const rows = await listFleetDeliveryPayments(actor.tenantId, { cursor, take, customerId: url.searchParams.get("customerId") });
    return ok(rows, buildPageMeta(rows, take));
  },
});
