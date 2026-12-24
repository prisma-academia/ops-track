import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { actOnInvoice } from "@/lib/commercial/invoicing";
import { clientsRepo, tenantScope } from "@/lib/db/repositories";

/** FIN-001: one client invoice with its lines. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_READ.key, module: "STATION" },
  handler: async ({ params }) => ({ invoice: await clientsRepo(tenantScope()).invoice(params.id) }),
});

const Body = z.object({ action: z.enum(["issue", "cancel", "write_off"]), reason: z.string().trim().max(500).optional() });

/**
 * FIN-001: issue a draft (assigns the number and due date), cancel, or write off an overdue invoice.
 * Q1: cancel frees the fills for the next invoice. Q2: write-off (owner) lowers the debt and posts bad debt 6100.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  body: Body,
  handler: async ({ actor, body, params, meta }) => {
    const id = params.id;
    if (body.action === "write_off" && !actor.isOwner) throw new DomainError(403, "owner_approval_required", "Only the owner can write an invoice off.");
    const invoice = await actOnInvoice({ tenantId: actor.tenantId, invoiceId: id, action: body.action, actorId: actor.userId, reason: body.reason });
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: `client_invoice.${body.action}`, targetType: "ClientInvoice", targetId: id,
      after: {
        status: invoice.status, invoiceNumber: invoice.invoiceNumber, reason: body.reason ?? null,
        // Q2: the unpaid balance taken off the client's debt and posted to bad debts.
        ...(body.action === "write_off" ? { writtenOffAmount: invoice.writtenOffAmount.toString() } : {}),
      },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return { invoice };
  },
});
