import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { accountMapping, saveAccountMapping } from "@/lib/finance/accounting-export";

/** FIN-010: each ledger account with the code it has in the accountant's chart. */
export const GET = defineRoute({
  auth: { kind: "tenant", anyOf: [PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key, PERMISSIONS.TENANT_FLEET_LEDGER_READ.key], forbiddenMessage: "You need profit report or ledger access." },
  handler: async ({ actor }) => ({ accounts: await accountMapping(actor.tenantId) }),
});

/** Save external codes (owner: the mapping changes every export). */
export const PATCH = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can change the account mapping." },
  body: z.object({ mappings: z.array(z.object({ accountId: z.string().min(1), externalCode: z.string().trim().max(40).nullable() })).min(1).max(500) }),
  handler: async ({ actor, body, meta }) => {
    const result = await saveAccountMapping(actor.tenantId, body.mappings);
    if (result.changed) {
      await audit({
        actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
        action: "ledger.account_mapping", targetType: "LedgerAccount", after: { changes: result.changes },
        ip: meta.ip, userAgent: meta.userAgent,
      });
    }
    return { changed: result.changed };
  },
});
