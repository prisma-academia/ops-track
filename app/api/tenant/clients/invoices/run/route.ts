import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { draftCycleInvoices } from "@/lib/commercial/invoicing";

/** FIN-001: draft due invoices now instead of waiting for the nightly job (this workspace only). */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(PERMISSIONS.TENANT_CLIENTS_WRITE.key, "STATION");
    return ok(await draftCycleInvoices(new Date(), { tenantId: actor.tenantId }));
  } catch (e) {
    return handleError(e);
  }
}
