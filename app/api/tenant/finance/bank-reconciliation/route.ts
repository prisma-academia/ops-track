import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { reconcilableAccounts, reconciliationView } from "@/lib/finance/bank-reconciliation";

/** FIN-007: an account's statement lines with match suggestions, totals by status and recent imports. Without an account: the accounts you may reconcile. */
export const GET = defineRoute({
  auth: { kind: "tenant", anyOf: [PERMISSIONS.TENANT_BANK_ACCOUNTS_READ.key, PERMISSIONS.TENANT_FLEET_BANK_ACCOUNTS_READ.key], forbiddenMessage: "You need bank account access to reconcile statements." },
  query: z.object({
    bankAccountId: z.string().min(1).optional(),
    status: z.enum(["UNMATCHED", "MATCHED", "IGNORED", "ALL"]).optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
  }),
  handler: async ({ actor, query }) => {
    const accounts = await reconcilableAccounts(actor);
    if (!query.bankAccountId) return { accounts, view: null };
    return { accounts, view: await reconciliationView(actor, query.bankAccountId, { status: query.status ?? "UNMATCHED", limit: query.limit }) };
  },
});
