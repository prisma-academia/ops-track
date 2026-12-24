import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { eInvoiceFor, eInvoiceNotesFor, fetchSignedEInvoice, submitEInvoice, submitEInvoiceNote, syncEInvoicePayment } from "@/lib/tax/einvoice/service";

/**
 * FIN-011 (US-16.2): send an issued invoice to NRS now, or retry a failed submission.
 * `action`: "submit" (default), "sync_payment" (tell NRS what has been paid) or
 * "submit_note" with `noteId` (send or retry an NRS credit note).
 */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  body: z.object({
    action: z.enum(["submit", "sync_payment", "submit_note"]).default("submit"),
    noteId: z.string().uuid().optional(),
  }).default({ action: "submit" }),
  handler: async ({ actor, params, body, meta }) => {
    let after: Record<string, unknown>;
    let outcome: unknown;
    if (body.action === "sync_payment") {
      const out = await syncEInvoicePayment(actor.tenantId, params.id);
      outcome = out;
      after = { action: body.action, status: out.status, paymentStatus: out.paymentStatus ?? null, error: out.error ?? null };
    } else if (body.action === "submit_note") {
      if (!body.noteId) throw new DomainError(400, "validation_error", "Say which credit note to send.");
      const notes = await eInvoiceNotesFor(actor.tenantId, params.id);
      if (!notes.some((n) => n.id === body.noteId)) throw new DomainError(404, "not_found", "Credit note not found on this invoice.");
      const out = await submitEInvoiceNote(actor.tenantId, body.noteId);
      outcome = out;
      after = { action: body.action, noteId: body.noteId, status: out.status, irn: out.irn ?? null, error: out.error ?? null };
    } else {
      const out = await submitEInvoice(actor.tenantId, params.id);
      if (out.status === "SKIPPED" && !out.irn) throw new DomainError(409, "einvoice_disabled", out.error ?? "E-invoicing is off for this workspace.");
      outcome = out;
      after = { status: out.status, irn: out.irn ?? null, error: out.error ?? null };
    }
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "client_invoice.einvoice_submit", targetType: "ClientInvoice", targetId: params.id,
      after, ip: meta.ip, userAgent: meta.userAgent,
    });
    const [submission, notes] = await Promise.all([eInvoiceFor(actor.tenantId, params.id), eInvoiceNotesFor(actor.tenantId, params.id)]);
    return { outcome, submission, notes };
  },
});

/** FIN-011: the invoice as NRS signed it (downloaded and decrypted; live NRS transport only). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_READ.key, module: "STATION" },
  handler: async ({ actor, params }) => {
    const [submission, notes] = await Promise.all([eInvoiceFor(actor.tenantId, params.id), eInvoiceNotesFor(actor.tenantId, params.id)]);
    if (!submission) throw new DomainError(404, "not_found", "This invoice was not sent to NRS.");
    const signed = submission.live ? await fetchSignedEInvoice(actor.tenantId, params.id) : null;
    return { submission, notes, signed };
  },
});
