import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { settlementReport } from "@/lib/finance/pos-terminals";
import { addDays, daysBetween, type BusinessDate } from "@/lib/shared/time";
import { todayFor } from "@/lib/finance/bank-reconciliation";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** FIN-008: POS takings per station, settlement account and sale date against what reached the bank (from matched statement lines). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_BANK_ACCOUNTS_READ.key, module: "STATION" },
  query: z.object({ from: date.optional(), to: date.optional() }),
  handler: async ({ actor, query }) => {
    const today = await todayFor(actor.tenantId);
    const to = (query.to ?? today) as BusinessDate;
    const from = (query.from ?? addDays(to, -13)) as BusinessDate;
    if (from > to || daysBetween(from, to) > 92) throw new DomainError(400, "validation_error", "Choose a range of up to three months.");
    return settlementReport(actor.tenantId, from, to);
  },
});
