import { withTenantRls } from "@/lib/db/rls";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import type { ClientInvoiceStatus } from "@/lib/generated/prisma/client";

const STATUSES = ["DRAFT", "ISSUED", "UNPAID", "PART_PAID", "OVERDUE", "PAID", "CANCELLED", "WRITTEN_OFF"];

/** FIN-001: client invoices. ?status=DRAFT|ISSUED|OVERDUE|… &clientId= */
export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor(PERMISSIONS.TENANT_CLIENTS_READ.key, "STATION");
    const q = new URL(request.url).searchParams;
    const status = q.get("status");
    // ARCH-012: RLS pilot context "client_invoicing" (no-op unless switched on).
    const invoices = await withTenantRls("client_invoicing", (db) => db.clientInvoice.findMany({
      where: {
        tenantId: actor.tenantId,
        ...(status && STATUSES.includes(status) ? { status: status as ClientInvoiceStatus } : {}),
        ...(q.get("clientId") ? { clientId: q.get("clientId")! } : {}),
      },
      include: { client: { select: { id: true, companyName: true, firstName: true, lastName: true } }, _count: { select: { lines: true } } },
      orderBy: { createdAt: "desc" },
      take: 500,
    }));
    return ok({ invoices });
  } catch (e) {
    return handleError(e);
  }
}
