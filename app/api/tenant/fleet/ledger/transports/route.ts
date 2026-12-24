import { PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { defineRoute } from "@/lib/api/define-route";
import { parsePagination, buildPageMeta } from "@/lib/api/pagination";
import { listFleetTransportLedger } from "@/lib/fleet/ledger-lists";

/** Fleet ledger: trips (optional transporterId), newest first, cursor paged. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_LEDGER_READ.key, module: "FLEET" },
  handler: async ({ actor, request }) => {
    const url = new URL(request.url);
    const { cursor, take } = parsePagination(url.searchParams);
    const rows = await listFleetTransportLedger(actor.tenantId, { cursor, take, transporterId: url.searchParams.get("transporterId") });
    return ok(rows, buildPageMeta(rows, take));
  },
});
