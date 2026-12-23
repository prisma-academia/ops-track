import { PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { defineRoute } from "@/lib/api/define-route";
import { parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { stationAssetsRepo, tenantScope } from "@/lib/db/repositories";

/** A tank's stock movements, newest first (?page=&take=, ?search= on the notes). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ params, request }) => {
    const q = new URL(request.url).searchParams;
    const { page, take, skip } = parseOffsetPagination(q);
    const { items, totalItems } = await stationAssetsRepo(tenantScope()).stockMovements(params.id, params.tankId, { take, skip }, q.get("search") || undefined);
    return ok(items, buildOffsetPageMeta(totalItems, page, take));
  },
});
