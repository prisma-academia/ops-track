import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { transporterStatement } from "@/lib/fleet/settlement";

/** FLT-005 (US-10.2): statement for ?from=YYYY-MM-DD&to=YYYY-MM-DD (to exclusive; default this month). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_PAYMENTS_READ.key, "FLEET");
    const url = new URL(request.url);
    const now = new Date();
    const parse = (v: string | null, fallback: Date) => {
      if (!v) return fallback;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new DomainError(400, "validation_error", "Dates are YYYY-MM-DD.");
      return new Date(`${v}T00:00:00Z`);
    };
    const from = parse(url.searchParams.get("from"), new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
    const to = parse(url.searchParams.get("to"), new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
    if (to <= from) throw new DomainError(400, "validation_error", "The end date must be after the start date.");
    return ok(await transporterStatement(actor.tenantId, id, from, to));
  } catch (e) {
    return handleError(e);
  }
}
