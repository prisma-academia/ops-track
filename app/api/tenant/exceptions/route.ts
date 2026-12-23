import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { listExceptions } from "@/lib/exceptions/inbox";

/** EXC-001: the exceptions inbox. Filters: status, severity, category, stationId, ownerId (or "me"), overdue=1. */
export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor(PERMISSIONS.TENANT_TICKETS_READ.key, "STATION");
    const q = new URL(request.url).searchParams;
    const { page, take, skip } = parseOffsetPagination(q);
    const { items, counts } = await listExceptions(
      { tenantId: actor.tenantId, userId: actor.userId, orgId: await resolveActiveOrgId(actor) },
      { status: q.get("status"), severity: q.get("severity"), category: q.get("category"), stationId: q.get("stationId"), ownerId: q.get("ownerId"), overdue: q.get("overdue") === "1" },
    );
    return ok({ items: items.slice(skip, skip + take), counts, meta: buildOffsetPageMeta(items.length, page, take) });
  } catch (e) {
    return handleError(e);
  }
}
