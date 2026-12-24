import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { pdfResponse } from "@/lib/documents/service";
import { CLIENT_DOCUMENT_KINDS, clientDocumentPdf } from "@/lib/client-portal/documents";
import { zBusinessDate } from "@/lib/shared/time";

const Kind = z.enum(CLIENT_DOCUMENT_KINDS);

/**
 * COM-004: a PDF of the client's own invoice, fill receipt or statement
 * (`/api/client/documents/statement/me?from=&to=`, default the last 30 days),
 * with the QR code that opens the public verification page (UX-010).
 * `inline=1` opens it in the browser instead of downloading.
 */
export const GET = defineRoute({
  auth: { kind: "client" },
  query: z.object({ from: zBusinessDate().optional(), to: zBusinessDate().optional(), inline: z.enum(["0", "1"]).optional() }),
  handler: async ({ actor, params, query }) => {
    const kind = Kind.safeParse(params.kind);
    if (!kind.success) throw new DomainError(404, "not_found", "Unknown document type.");
    const { pdf, filename } = await clientDocumentPdf(actor, kind.data, params.id, { from: query.from, to: query.to });
    return pdfResponse(pdf, filename, { inline: query.inline === "1", cache: "none" });
  },
});
