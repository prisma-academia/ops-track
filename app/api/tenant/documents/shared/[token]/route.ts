import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { pdfResponse, sharedDocumentPdf } from "@/lib/documents/service";

/**
 * UX-010: the PDF behind a share link, without signing in. The signed token
 * names the workspace and record; an expired or altered link is a 404.
 */
export const GET = defineRoute({
  auth: { kind: "public" },
  rateLimit: RATE_PRESETS.DOCUMENT_LINK,
  handler: async ({ params }) => {
    const doc = await sharedDocumentPdf(params.token);
    if (!doc) throw new DomainError(404, "not_found", "This link has expired or is not valid. Ask the sender for a new one.");
    return pdfResponse(doc.pdf, doc.filename, { inline: true, cache: "none" });
  },
});
