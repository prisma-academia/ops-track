import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { assertMayOpenDocument, documentPdf, documentRef, pdfResponse, zDocumentKind } from "@/lib/documents/service";
import { zBusinessDate } from "@/lib/shared/time";

/**
 * UX-010: a server-made PDF (invoice, receipt, waybill or client statement)
 * with a QR code that opens the public verification page. Statements take a
 * period (`from`, `to`; default the last 30 days). `inline=1` opens it in the
 * browser instead of downloading.
 */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  query: z.object({ from: zBusinessDate().optional(), to: zBusinessDate().optional(), inline: z.enum(["0", "1"]).optional() }),
  handler: async ({ actor, params, query }) => {
    const kind = zDocumentKind.safeParse(params.kind);
    if (!kind.success) throw new DomainError(404, "not_found", "Unknown document type.");
    assertMayOpenDocument(actor, kind.data);
    const { pdf, filename } = await documentPdf(documentRef(actor.tenantId, kind.data, params.id, query));
    return pdfResponse(pdf, filename, { inline: query.inline === "1" });
  },
});
