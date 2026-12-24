import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { issueCreditNote } from "@/lib/commercial/invoice-adjustments";
import { sendCreditNoteEmailQuietly } from "@/lib/commercial/credit-note-email";

const Body = z.object({
  amount: z.number().positive().max(1_000_000_000_000),
  reason: z.string().trim().min(1).max(500),
  /** R2-1: e-mail the credit note PDF to the client (on by default; skipped quietly when the client has no e-mail). */
  emailClient: z.boolean().default(true),
});

/**
 * Q1 (FIN-001): the owner raises a credit note: part or all of what is still
 * owed is forgiven, the debt drops and it is posted (Dr sales and, R2-1,
 * always Dr VAT output for its VAT share / Cr receivables). R2-1: the credit
 * note PDF is e-mailed to the client unless `emailClient` is false.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  body: Body,
  handler: async ({ actor, body, params, meta }) => {
    if (!actor.isOwner) throw new DomainError(403, "owner_approval_required", "Only the owner can raise a credit note.");
    const note = await issueCreditNote({ tenantId: actor.tenantId, invoiceId: params.id, amount: body.amount, reason: body.reason, actorId: actor.userId });
    const sent = body.emailClient ? await sendCreditNoteEmailQuietly(actor.tenantId, note.adjustmentId) : null;
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "client_invoice.credit_note", targetType: "ClientInvoice", targetId: params.id,
      before: { status: note.fromStatus },
      after: { status: note.status, creditNote: note.number, amount: note.amount, invoiceNumber: note.invoiceNumber, reason: body.reason, vatReversed: true, emailedTo: sent?.sentTo ?? null },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return { creditNote: { ...note, sentTo: sent?.sentTo ?? null } };
  },
});
