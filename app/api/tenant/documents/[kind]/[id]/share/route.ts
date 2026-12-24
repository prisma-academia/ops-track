import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { assertMayOpenDocument, DocumentQuery, documentRef, ShareInput, shareDocument, zDocumentKind } from "@/lib/documents/service";

/**
 * UX-010: a signed, expiring download link for a document (default 7 days),
 * returned to copy, or sent by e-mail or WhatsApp (adapter, D-08). Audited.
 */
export const POST = defineRoute({
  auth: { kind: "tenant" },
  query: DocumentQuery,
  body: ShareInput,
  handler: async ({ actor, params, query, body, meta }) => {
    const kind = zDocumentKind.safeParse(params.kind);
    if (!kind.success) throw new DomainError(404, "not_found", "Unknown document type.");
    assertMayOpenDocument(actor, kind.data);
    return shareDocument(actor, documentRef(actor.tenantId, kind.data, params.id, query), body, meta);
  },
});
