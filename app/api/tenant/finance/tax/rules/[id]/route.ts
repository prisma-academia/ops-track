import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { setTaxRuleActive } from "@/lib/tax/rules";

/** FIN-011: switch a tax rule off or on again (owner). Recorded tax keeps the rate it used. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can change tax rates." },
  body: z.object({ active: z.boolean() }),
  handler: async ({ actor, body, params, meta }) => {
    const rule = await setTaxRuleActive(actor.tenantId, params.id, body.active);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: body.active ? "tax.rule_activate" : "tax.rule_deactivate", targetType: "TaxRule", targetId: params.id,
      after: { active: body.active }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { rule: { ...rule, ratePercent: rule.ratePercent.toString() } };
  },
});
