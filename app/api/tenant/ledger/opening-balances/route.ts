import { z } from "zod";
import { requireTenantActor } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { DomainError } from "@/lib/api/domain-error";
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
const Body = z.object({ asOf: DateStr, lines: z.array(Line).min(1).max(2000) });

/** D-67 (open): opening balances are struck by the tenant owner only. */
async function owner() {
  const actor = await requireTenantActor();
  if (!actor.isOwner) throw new DomainError(403, "forbidden", "Only the business owner can strike opening balances.");
  return actor;
}

/** DM-009: the cut-over status, and a proposal at `asOf` built from the app's records. */
export async function GET(request: Request) {
  try {
    const actor = await owner();
    const asOf = DateStr.parse(new URL(request.url).searchParams.get("asOf") ?? new Date().toISOString().slice(0, 10)) as BusinessDate;
    const status = await cutoverStatus(actor.tenantId);
    return ok({ ...status, asOf, lines: status.cutoverDate ? [] : await proposeOpeningBalances(actor.tenantId, asOf) });
  } catch (e) {
    return handleError(e);
  }
}

/** DM-009: post the reviewed opening balances (once) and start the ledger at that date. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await owner();
    const body = Body.parse(await request.json());
    if (body.asOf > new Date().toISOString().slice(0, 10)) throw new DomainError(400, "validation_error", "The cut-over date can't be in the future.");
    const journal = await postOpeningBalances({ tenantId: actor.tenantId, asOf: body.asOf as BusinessDate, lines: body.lines, userId: actor.userId });
    const meta = requestMeta(request);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "ledger.opening_balances", targetType: "Journal", targetId: journal.id, after: { asOf: body.asOf, lines: body.lines.length }, ip: meta.ip, userAgent: meta.userAgent });
    return ok({ journal: { id: journal.id, number: journal.number }, cutoverDate: body.asOf }, undefined, 201);
  } catch (e) {
    return handleError(e);
  }
}
