import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { clientsRepo, tenantScope } from "@/lib/db/repositories";

/** FIN-001: client invoices. ?status=DRAFT|ISSUED|OVERDUE|… &clientId= */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_READ.key, module: "STATION" },
  handler: async ({ request }) => {
    const q = new URL(request.url).searchParams;
    return { invoices: await clientsRepo(tenantScope()).listInvoices({ status: q.get("status"), clientId: q.get("clientId") }) };
  },
});
