import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { DomainError } from "@/lib/api/domain-error";
import { prisma } from "@/lib/db/client";
import { monthRange, parsePnlScope, pnlJournalLines } from "@/lib/ledger/pnl";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * FIN-006 drill-down: the posted journal lines behind a P&L figure for a
 * month. `scope` is a station id, `trip:<id>`, `none` (not tied to a station)
 * or `all`; `section` narrows to revenue, cost of sales or expenses.
 */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key },
  query: z.object({
    month: z.string().regex(MONTH, "Use YYYY-MM."),
    scope: z.string().trim().min(1).max(80).default("all"),
    section: z.enum(["revenue", "costOfSales", "operatingExpenses"]).optional(),
    limit: z.coerce.number().int().min(1).max(1000).default(300),
  }),
  handler: async ({ actor, query }) => {
    const orgId = await resolveActiveOrgId(actor);
    const stationIds = orgId ? (await prisma.station.findMany({ where: { tenantId: actor.tenantId, organizationId: orgId }, select: { id: true } })).map((s) => s.id) : undefined;
    const scope = parsePnlScope(query.scope);
    if (stationIds && scope !== "all" && !(typeof scope === "object" && "stationId" in scope && stationIds.includes(scope.stationId))) {
      throw new DomainError(403, "forbidden", "That station isn't in the selected organisation.");
    }
    return { month: query.month, ...(await pnlJournalLines({ tenantId: actor.tenantId, ...monthRange(query.month), scope, section: query.section, stationIds, limit: query.limit })) };
  },
});

