import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { projectAgeing, readAgeing } from "@/lib/read-models/ageing";

/** Profit-report readers (station) or fleet ledger readers; owners always. */
const AUTH = { kind: "tenant", anyOf: [PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key, PERMISSIONS.TENANT_FLEET_LEDGER_READ.key], forbiddenMessage: "You need profit report or ledger access to see receivables and payables." } as const;

/** DM-008: receivables and payables ageing per counterparty, from the party_ageing read model. */
export const GET = defineRoute({
  auth: AUTH,
  query: z.object({ side: z.enum(["RECEIVABLE", "PAYABLE"]).optional() }),
  handler: async ({ actor, query }) => readAgeing(actor.tenantId, query.side),
});

/** DM-008: re-project the ageing now (it is otherwise refreshed nightly). */
export const POST = defineRoute({
  auth: AUTH,
  handler: async ({ actor }) => projectAgeing(actor.tenantId),
});
