import { audit } from "@/lib/auth/audit";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { sendCreditNoteEmail } from "@/lib/commercial/credit-note-email";

/** R2-1 (FIN-002): e-mail (or e-mail again) a credit note PDF to the client's account e-mail. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  rateLimit: { name: "credit-note-email", limit: 20, windowSeconds: 15 * 60 },
  handler: async ({ actor, params, meta }) => {
    const { id, noteId } = params as { id: string; noteId: string };
    const sent = await sendCreditNoteEmail(actor.tenantId, noteId, id);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "client_invoice.credit_note_emailed", targetType: "ClientInvoiceAdjustment", targetId: noteId,
      after: { creditNote: sent.creditNote, invoiceId: id, sentTo: sent.sentTo }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { creditNote: sent.creditNote, sentTo: sent.sentTo };
  },
});
