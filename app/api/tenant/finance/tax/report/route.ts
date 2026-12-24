import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { exportResponse } from "@/lib/finance/accounting-export";
import { PERIOD_RE, taxReport, taxReportSheet } from "@/lib/tax/report";

/** FIN-011: VAT charged, WHT withheld by clients and WHT withheld from suppliers for a month (format=csv|xlsx to download). */
export const GET = defineRoute({
  auth: { kind: "tenant", anyOf: [PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key], forbiddenMessage: "You need profit report access to see the tax report." },
  query: z.object({
    period: z.string().regex(PERIOD_RE, "Use a month like 2026-12."),
    format: z.enum(["json", "csv", "xlsx"]).default("json"),
  }),
  handler: async ({ actor, query }) => {
    const report = await taxReport(actor.tenantId, query.period);
    if (query.format === "json") return { report };
    return exportResponse(taxReportSheet(report), query.format, `tax-${query.period}`);
  },
});
