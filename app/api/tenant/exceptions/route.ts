import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/auth/permissions";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { listExceptions } from "@/lib/exceptions/inbox";
import { fleetExceptions } from "@/lib/exceptions/fleet";

/**
 * EXC-001: the exceptions inbox. Filters: status, severity, category, stationId, ownerId (or "me"), overdue=1.
 * `fleet` lists open trip incidents and expiring documents when the person may see the fleet (not paginated).
 */
export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor(PERMISSIONS.TENANT_TICKETS_READ.key, "STATION");
    const q = new URL(request.url).searchParams;
    const { page, take, skip } = parseOffsetPagination(q);
    const { items, counts } = await listExceptions(
      { tenantId: actor.tenantId, userId: actor.userId, orgId: await resolveActiveOrgId(actor) },
      { status: q.get("status"), severity: q.get("severity"), category: q.get("category"), stationId: q.get("stationId"), ownerId: q.get("ownerId"), overdue: q.get("overdue") === "1" },
    );
    const seesFleet = (actor.activeModules ?? []).includes("FLEET") && (actor.isOwner || hasPermission(actor, PERMISSIONS.TENANT_FLEET_TRANSPORTS_READ.key) || hasPermission(actor, PERMISSIONS.TENANT_FLEET_TRUCKS_READ.key));
    const fleet = seesFleet && q.get("fleet") !== "0" ? await fleetExceptions(actor.tenantId) : [];
    return ok({ items: items.slice(skip, skip + take), counts, fleet, meta: buildOffsetPageMeta(items.length, page, take) });
  } catch (e) {
    return handleError(e);
  }
}
