import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { matchLine, setLineAside, unmatchLine } from "@/lib/finance/bank-reconciliation";
import { BANK_LINE_CATEGORIES } from "@/lib/ledger/posting-rules";

/**
 * FIN-007: decide a statement line. `match` links it to a suggestion (a
 * lodgement is confirmed, a client payment is recorded); `explain` marks it
 * as something else with a note (bank charge, interest) and, optionally, a
 * category that posts it to the ledger (FIN-007); `ignore` sets it
 * aside with a note; `unmatch` undoes any of these except a client payment.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", anyOf: [PERMISSIONS.TENANT_BANK_ACCOUNTS_WRITE.key, PERMISSIONS.TENANT_FLEET_BANK_ACCOUNTS_WRITE.key], forbiddenMessage: "You need bank account rights to reconcile statements." },
  body: z.discriminatedUnion("action", [
    z.object({ action: z.literal("match"), targetType: z.enum(["CashMovement", "PosSettlement", "SalesPayment", "Client", "ClientInvoice", "Transaction", "Journal"]), targetId: z.string().min(1).max(200), note: z.string().trim().max(500).optional() }),
    z.object({ action: z.literal("explain"), note: z.string().trim().min(3).max(500), category: z.enum(BANK_LINE_CATEGORIES).optional() }),
    z.object({ action: z.literal("ignore"), note: z.string().trim().min(3).max(500) }),
    z.object({ action: z.literal("unmatch") }),
  ]),
  handler: async ({ actor, body, params, meta }) => {
    const id = (params as { id: string }).id;
    const result = body.action === "match"
      ? await matchLine(actor, id, body)
      : body.action === "unmatch"
        ? await unmatchLine(actor, id)
        : await setLineAside(actor, id, body.action, body.note, body.action === "explain" ? body.category : undefined);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: `bank_statement_line.${body.action}`, targetType: "BankStatementLine", targetId: id,
      after: body as object, before: "previous" in result ? (result.previous as object | null) : undefined,
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return result;
  },
});
