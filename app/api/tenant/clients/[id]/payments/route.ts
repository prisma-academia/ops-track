import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { recordClientPayment } from "@/lib/commercial/client-payments";
import { sendPaymentReceiptQuietly } from "@/lib/finance/receipt-email";

/** D-06: staff record money a client paid outside the app (no online collection). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  body: z.object({
    amount: z.number().positive().max(1_000_000_000),
    purpose: z.enum(["DEPOSIT", "INVOICE_PAYMENT", "DEBT_SETTLEMENT"]),
    method: z.enum(["CASH", "TRANSFER", "POS", "CHEQUE"]),
    reference: z.string().trim().min(3).max(100).optional(),
    invoiceId: z.string().min(1).optional(),
    note: z.string().trim().max(300).optional(),
    /** FIN-011: WHT the client withheld (credit note); added to `amount` to settle their debt. */
    whtWithheld: z.number().min(0).max(1_000_000_000).optional(),
    /** FIN-002: e-mail the receipt to the client (default on; skipped when they have no e-mail). */
    emailReceipt: z.boolean().optional(),
  }),
  idempotent: true,
  status: 201,
  handler: async ({ actor, body, params, meta }) => {
    const { emailReceipt, ...input } = body;
    const payment = await recordClientPayment({ tenantId: actor.tenantId, clientId: params.id, ...input });
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "client.payment_recorded", targetType: "Client", targetId: params.id,
      after: { reference: payment.reference, amount: body.amount, purpose: body.purpose, method: body.method, invoiceId: body.invoiceId ?? null, whtWithheld: body.whtWithheld ?? 0 },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    const receipt = emailReceipt === false ? null : await sendPaymentReceiptQuietly(actor.tenantId, payment.reference);
    return { payment, receiptSentTo: receipt?.sentTo ?? null };
  },
});
