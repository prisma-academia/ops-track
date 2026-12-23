import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { eInvoiceFor, submitEInvoice } from "@/lib/tax/einvoice/service";

/** FIN-011 (US-16.2): send an issued invoice to NRS now, or retry a failed submission. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  handler: async ({ actor, params, meta }) => {
    const out = await submitEInvoice(actor.tenantId, params.id);
    if (out.status === "SKIPPED" && !out.irn) throw new DomainError(409, "einvoice_disabled", out.error ?? "E-invoicing is off for this workspace.");
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "client_invoice.einvoice_submit", targetType: "ClientInvoice", targetId: params.id,
      after: { status: out.status, irn: out.irn ?? null, error: out.error ?? null }, ip: meta.ip, userAgent: meta.userAgent,
    });
    const submission = await eInvoiceFor(actor.tenantId, params.id);
    return { outcome: out, submission };
  },
});
