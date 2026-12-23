import { PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { defineRoute } from "@/lib/api/define-route";
import { parsePagination, buildPageMeta } from "@/lib/api/pagination";
import { listFleetExpenseLedger } from "@/lib/fleet/ledger-lists";

/** Fleet ledger: expenses and other outflows, newest first, cursor paged. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_LEDGER_READ.key, module: "FLEET" },
  handler: async ({ actor, request }) => {
    const url = new URL(request.url);
    const { cursor, take } = parsePagination(url.searchParams);
    const rows = await listFleetExpenseLedger(actor.tenantId, { cursor, take });
    return ok(rows, buildPageMeta(rows, take));
  },
});
