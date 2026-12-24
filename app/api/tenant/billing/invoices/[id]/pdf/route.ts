import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { selfServeBillingEnabled } from "@/lib/billing/access";
import { workspaceInvoicePdf } from "@/lib/billing/invoice-pdf";
import { pdfResponse } from "@/lib/documents/service";

/** CON-004 (follow-up): the owner downloads one of the workspace's OpsTrack invoices as a PDF. */
export const GET = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner can manage billing." },
  rateLimit: { name: "billing-invoice-pdf", limit: 60, windowSeconds: 15 * 60 },
  handler: async ({ params }) => {
    if (!selfServeBillingEnabled()) throw new DomainError(404, "billing_not_enabled", "Online billing is not enabled.");
    const { pdf, filename } = await workspaceInvoicePdf(params.id);
    return pdfResponse(pdf, filename, { cache: "none" });
  },
});
