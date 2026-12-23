import { z } from "zod";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/auth/permissions";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { loadFill, fillPreview } from "@/lib/commercial/dispense";

const Query = z.object({
  stationId: z.string().min(1), clientId: z.string().min(1), vehicleId: z.string().min(1), driverId: z.string().min(1),
  productType: z.enum(["PMS", "AGO", "DPK", "LPG"]), liters: z.coerce.number().positive().optional(),
});

/** COM-002 (US-11.3): server price, what's left today, the most that can be pumped, and whether approval or a PIN is needed. */
export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor();
    const allowed = hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key) || hasPermission(actor, PERMISSIONS.MOBILE_TENANT_SHIFTS_WRITE.key) || hasPermission(actor, PERMISSIONS.MOBILE_TENANT_REPORTS_WRITE.key);
    if (!allowed) throw new DomainError(403, "forbidden", "You are not allowed to dispense on client accounts.");
    const q = Query.parse(Object.fromEntries(new URL(request.url).searchParams));
    const fill = await loadFill({ tenantId: actor.tenantId, ...q });
    return ok(fillPreview(fill, q.liters));
  } catch (e) {
    return handleError(e);
  }
}
