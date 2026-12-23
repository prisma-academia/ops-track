import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { csvFilename, csvStreamResponse } from "@/lib/format/csv";
import { SETTLEMENT_CSV_HEADER, SETTLEMENT_STATUSES, settlementCsvRows } from "@/lib/billing/settlements";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

/** BIL-015: settlement statements line by line as CSV (received date range, status; audited). */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_READ.key },
  rateLimit: { name: "table-export", limit: 20, windowSeconds: 15 * 60 },
  query: z.object({ from: day.optional(), to: day.optional(), status: z.enum(SETTLEMENT_STATUSES).optional() }),
  handler: async ({ actor, query, meta }) => {
    const from = query.from ? new Date(`${query.from}T00:00:00Z`) : undefined;
    // "to" is inclusive: everything received before the next day.
    const to = query.to ? new Date(new Date(`${query.to}T00:00:00Z`).getTime() + 86_400_000) : undefined;
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "billing.settlements_export", targetType: "BillingSettlement", after: { from: query.from ?? null, to: query.to ?? null, status: query.status ?? null }, ip: meta.ip, userAgent: meta.userAgent });
    return csvStreamResponse(csvFilename("yusr-settlements"), SETTLEMENT_CSV_HEADER, settlementCsvRows({ from, to, status: query.status }));
  },
});
