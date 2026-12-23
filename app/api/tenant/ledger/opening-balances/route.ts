import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { cutoverStatus, postOpeningBalances, proposeOpeningBalances } from "@/lib/ledger/cutover";
import type { BusinessDate } from "@/lib/shared/time";

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
const Line = z.object({
  code: z.string().regex(/^\d{4}$/),
  side: z.enum(["debit", "credit"]),
  amount: z.string().regex(/^\d{1,15}(\.\d{1,2})?$/, "Amounts are positive naira with up to 2 decimals."),
  stationId: z.string().uuid().nullish(),
  partyType: z.enum(["Client", "Transporter", "Supplier"]).nullish(),
  partyId: z.string().max(64).nullish(),
  productCode: z.string().max(16).nullish(),
  litres: z.string().regex(/^\d{1,12}(\.\d{1,3})?$/).nullish(),
  memo: z.string().trim().max(200).nullish(),
});

/** D-67 (open): opening balances are struck by the tenant owner only. */
const OWNER = { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can strike opening balances." } as const;

/** DM-009: the cut-over status, and a proposal at `asOf` built from the app's records. */
export const GET = defineRoute({
  auth: OWNER,
  query: z.object({ asOf: DateStr.optional() }),
  handler: async ({ actor, query }) => {
    const asOf = (query.asOf ?? new Date().toISOString().slice(0, 10)) as BusinessDate;
    const status = await cutoverStatus(actor.tenantId);
    return { ...status, asOf, lines: status.cutoverDate ? [] : await proposeOpeningBalances(actor.tenantId, asOf) };
  },
});

/** DM-009: post the reviewed opening balances (once) and start the ledger at that date. */
export const POST = defineRoute({
  auth: OWNER,
  body: z.object({ asOf: DateStr, lines: z.array(Line).min(1).max(2000) }),
  handler: async ({ actor, body, meta }) => {
    if (body.asOf > new Date().toISOString().slice(0, 10)) throw new DomainError(400, "validation_error", "The cut-over date can't be in the future.");
    const journal = await postOpeningBalances({ tenantId: actor.tenantId, asOf: body.asOf as BusinessDate, lines: body.lines, userId: actor.userId });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "ledger.opening_balances", targetType: "Journal", targetId: journal.id, after: { asOf: body.asOf, lines: body.lines.length }, ip: meta.ip, userAgent: meta.userAgent });
    return ok({ journal: { id: journal.id, number: journal.number }, cutoverDate: body.asOf }, undefined, 201);
  },
});
