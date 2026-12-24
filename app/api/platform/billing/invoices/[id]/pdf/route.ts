import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { consoleInvoicePdf } from "@/lib/billing/invoice-pdf";
import { pdfResponse } from "@/lib/documents/service";

/** CON-004 (follow-up): console staff download a workspace's platform invoice as a PDF (audited). */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_READ.key },
  rateLimit: { name: "billing-invoice-pdf", limit: 60, windowSeconds: 15 * 60 },
  handler: async ({ actor, params, meta }) => {
    const r = await consoleInvoicePdf(params.id);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "billing.invoice_pdf", targetType: "BillingInvoice", targetId: params.id, after: { number: r.number, tenantId: r.tenantId }, ip: meta.ip, userAgent: meta.userAgent });
    return pdfResponse(r.pdf, r.filename, { cache: "none" });
  },
});
