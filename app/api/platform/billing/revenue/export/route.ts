import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { csvFilename, csvStreamResponse } from "@/lib/format/csv";
import { REVENUE_CSV_HEADER, revenueCsvRow, revenueReport } from "@/lib/billing/revenue-report";

/** CON-004: the month-by-month revenue report as CSV (audited). */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_READ.key },
  rateLimit: { name: "table-export", limit: 20, windowSeconds: 15 * 60 },
  query: z.object({ months: z.coerce.number().int().min(1).max(36).optional() }),
  handler: async ({ actor, query, meta }) => {
    const r = await revenueReport({ months: query.months });
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "billing.revenue_export", targetType: "BillingInvoice", after: { months: r.months.length }, ip: meta.ip, userAgent: meta.userAgent });
    async function* rows() {
      for (const m of r.months) yield revenueCsvRow(m);
    }
    return csvStreamResponse(csvFilename("revenue-report"), REVENUE_CSV_HEADER, rows());
  },
});
