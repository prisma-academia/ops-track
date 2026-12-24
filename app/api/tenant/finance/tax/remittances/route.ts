import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { recordRemittance } from "@/lib/tax/remittances";

/** FIN-011: record VAT or WHT paid over to NRS for a month (owner only; posts Dr 2200/2210 / Cr bank or cash). */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can record tax payments." },
  body: z.object({
    kind: z.enum(["VAT", "WHT"]),
    period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "The period is a month, YYYY-MM."),
    amount: z.number().positive().max(10_000_000_000),
    paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD."),
    paidFrom: z.enum(["bank", "cash"]).default("bank"),
    reference: z.string().trim().max(100).nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
  }),
  idempotent: true,
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const remittance = await recordRemittance(actor.tenantId, actor.userId, body);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "tax.remittance_record", targetType: "TaxRemittance", targetId: remittance.id,
      after: remittance, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { remittance };
  },
});
