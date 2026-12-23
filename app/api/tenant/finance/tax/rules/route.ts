import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { TAX_ITEM_CODES, createTaxRule, listTaxRules, ruleInForce } from "@/lib/tax/rules";
import { businessDateOf } from "@/lib/shared/time";

/**
 * FIN-011: VAT and WHT rules. Anyone who records invoices or supplier
 * payments can read them (the payment forms offer the WHT rules).
 */
export const GET = defineRoute({
  auth: {
    kind: "tenant",
    anyOf: [PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key, PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, PERMISSIONS.TENANT_CLIENTS_WRITE.key],
    forbiddenMessage: "You need profit report, payment or client access to see tax rules.",
  },
  query: z.object({
    kind: z.enum(["VAT", "WHT"]).optional(),
    appliesTo: z.enum(["SALES", "PURCHASES"]).optional(),
    /** "1": only rules in force today. */
    inForce: z.enum(["1"]).optional(),
  }),
  handler: async ({ actor, query }) => {
    const today = businessDateOf(new Date());
    const rules = (await listTaxRules(actor.tenantId)).filter(
      (r) => (!query.kind || r.kind === query.kind) && (!query.appliesTo || r.appliesTo === query.appliesTo) && (!query.inForce || ruleInForce(r, today)),
    );
    return { rules: rules.map((r) => ({ ...r, ratePercent: r.ratePercent.toString(), inForce: ruleInForce(r, today) })) };
  },
});

/** Owner only: a new rate (an open rule for the same item ends the day before it starts). */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can set tax rates." },
  body: z.object({
    kind: z.enum(["VAT", "WHT"]),
    appliesTo: z.enum(["SALES", "PURCHASES"]),
    itemCode: z.enum(TAX_ITEM_CODES).nullable(),
    name: z.string().trim().min(2).max(80),
    ratePercent: z.number().min(0).max(100),
    effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const rule = await createTaxRule(actor.tenantId, body, actor.userId);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "tax.rule_create", targetType: "TaxRule", targetId: rule.id,
      after: { ...body }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { rule: { ...rule, ratePercent: rule.ratePercent.toString() } };
  },
});
