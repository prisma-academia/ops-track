import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { autoMatch } from "@/lib/finance/bank-reconciliation";

/** FIN-007: apply every confident, unambiguous suggestion on one account (each line on its own). */
export const POST = defineRoute({
  auth: { kind: "tenant", anyOf: [PERMISSIONS.TENANT_BANK_ACCOUNTS_WRITE.key, PERMISSIONS.TENANT_FLEET_BANK_ACCOUNTS_WRITE.key], forbiddenMessage: "You need bank account rights to reconcile statements." },
  body: z.object({ bankAccountId: z.string().min(1) }),
  rateLimit: { name: "bank-auto-match", limit: 30, windowSeconds: 15 * 60 },
  handler: async ({ actor, body, meta }) => {
    const result = await autoMatch(actor, body.bankAccountId);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "bank_statement.auto_match", targetType: "BankAccount", targetId: body.bankAccountId,
      after: { matched: result.matched, failed: result.failed.length },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return result;
  },
});
