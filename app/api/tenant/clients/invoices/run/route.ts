import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { draftCycleInvoices } from "@/lib/commercial/invoicing";

/** FIN-001: draft due invoices now instead of waiting for the nightly job (this workspace only). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  handler: async ({ actor }) => draftCycleInvoices(new Date(), { tenantId: actor.tenantId }),
});
