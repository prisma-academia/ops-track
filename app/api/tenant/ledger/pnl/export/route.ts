import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { exportResponse } from "@/lib/finance/accounting-export";
import { orgStationIds } from "@/lib/ledger/pnl-scope";
import { parsePnlScope } from "@/lib/ledger/pnl";
import { pnlExportSheet } from "@/lib/ledger/pnl-export";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * FIN-006: the Profit & Loss as CSV or XLSX (audited): the month's summary by
 * station and trip, the month-by-month comparison (consolidated or one
 * station), or the journal lines behind a figure. Limited to the active
 * organisation's stations when one is selected.
 */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key },
  query: z.object({
    month: z.string().regex(MONTH, "Use YYYY-MM."),
    kind: z.enum(["summary", "months", "lines"]).default("summary"),
    format: z.enum(["csv", "xlsx"]).default("csv"),
    station: z.string().trim().min(1).max(80).optional(),
    scope: z.string().trim().min(1).max(80).default("all"),
    section: z.enum(["revenue", "costOfSales", "operatingExpenses"]).optional(),
  }),
  rateLimit: { name: "pnl-export", limit: 30, windowSeconds: 15 * 60 },
  handler: async ({ actor, query, meta }) => {
    const orgId = await resolveActiveOrgId(actor);
    const stationIds = await orgStationIds(actor.tenantId, orgId);
    const scope = parsePnlScope(query.scope);
    const inOrg = (id: string) => !stationIds || stationIds.includes(id);
    if (query.station && !(await orgStationIds(actor.tenantId, null, query.station))?.length) throw new DomainError(404, "not_found", "Station not found.");
    if ((query.station && !inOrg(query.station)) || (typeof scope === "object" && "stationId" in scope && !inOrg(scope.stationId)) || (stationIds && scope !== "all" && !(typeof scope === "object" && "stationId" in scope))) {
      throw new DomainError(403, "forbidden", "That isn't in the selected organisation.");
    }
    const sheet = await pnlExportSheet({
      tenantId: actor.tenantId, month: query.month, kind: query.kind, stationIds, stationId: query.station ?? null, scope, section: query.section,
      includeTrips: actor.activeModules?.includes("FLEET") ?? false,
    });
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "ledger.pnl_export", targetType: "Ledger", after: { month: query.month, kind: query.kind, format: query.format, scope: query.scope, station: query.station ?? null, rows: sheet.rows.length },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return exportResponse(sheet, query.format, `profit-and-loss-${query.kind}-${query.month}`);
  },
});
