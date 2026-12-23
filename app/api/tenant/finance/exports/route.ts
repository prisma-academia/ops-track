import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { buildAccountingExport, exportResponse } from "@/lib/finance/accounting-export";

/** FIN-010 (US-13.4): the journal, trial balance or chart of accounts for one month, as CSV or XLSX (audited). */
export const GET = defineRoute({
  auth: { kind: "tenant", anyOf: [PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key, PERMISSIONS.TENANT_FLEET_LEDGER_READ.key], forbiddenMessage: "You need profit report or ledger access to export the books." },
  query: z.object({
    kind: z.enum(["journal", "trial-balance", "chart"]),
    period: z.string().regex(/^\d{4}-\d{2}$/, "The period is a month, YYYY-MM."),
    format: z.enum(["csv", "xlsx"]).default("csv"),
  }),
  rateLimit: { name: "accounting-export", limit: 30, windowSeconds: 15 * 60 },
  handler: async ({ actor, query, meta }) => {
    const sheet = await buildAccountingExport(actor.tenantId, query.kind, query.period);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "ledger.export", targetType: "Ledger", after: { kind: query.kind, period: query.period, format: query.format, rows: sheet.rows.length },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return exportResponse(sheet, query.format, query.kind === "chart" ? "chart-of-accounts" : `${query.kind}-${query.period}`);
  },
});
