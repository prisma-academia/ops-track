import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { DomainError, handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { actOnInvoice } from "@/lib/commercial/invoicing";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_CLIENTS_READ.key, "STATION");
    const invoice = await prisma.clientInvoice.findFirst({
      where: { id, tenantId: actor.tenantId },
      include: { client: { select: { id: true, companyName: true, firstName: true, lastName: true, email: true, address: true, rcNumber: true } }, lines: { orderBy: { dispensedAt: "asc" } } },
    });
    if (!invoice) throw new DomainError(404, "not_found", "Invoice not found.");
    return ok({ invoice });
  } catch (e) {
    return handleError(e);
  }
}

const Body = z.object({ action: z.enum(["issue", "cancel", "write_off"]), reason: z.string().trim().max(500).optional() });

/** FIN-001: issue a draft (assigns the number and due date), cancel, or write off an overdue invoice. */
export async function POST(request: Request, { params }: Ctx) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_CLIENTS_WRITE.key, "STATION");
    const body = Body.parse(await request.json());
    if (body.action === "write_off" && !actor.isOwner) throw new DomainError(403, "owner_approval_required", "Only the owner can write an invoice off.");
    const invoice = await actOnInvoice({ tenantId: actor.tenantId, invoiceId: id, action: body.action, actorId: actor.userId, reason: body.reason });
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: `client_invoice.${body.action}`, targetType: "ClientInvoice", targetId: id,
      after: { status: invoice.status, invoiceNumber: invoice.invoiceNumber }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return ok({ invoice });
  } catch (e) {
    return handleError(e);
  }
}
