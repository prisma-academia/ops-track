import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { monthRange, profitAndLoss, profitAndLossByMonth } from "@/lib/ledger/pnl";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * FIN-006: P&L from the books for a month, by station, by trip or
 * consolidated, plus the months before it for comparison. Limited to the
 * active organisation's stations when one is selected. `compareStation`
 * gives the month-by-month comparison for that one station.
 */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key },
  query: z.object({
    month: z.string().regex(MONTH, "Use YYYY-MM."),
    by: z.enum(["station", "trip", "none"]).default("none"),
    compareMonths: z.coerce.number().int().min(1).max(24).default(6),
    compareStation: z.string().trim().min(1).max(80).optional(),
  }),
  handler: async ({ actor, query }) => {
    const orgId = await resolveActiveOrgId(actor);
    const stationIds = orgId ? (await prisma.station.findMany({ where: { tenantId: actor.tenantId, organizationId: orgId }, select: { id: true } })).map((s) => s.id) : undefined;
    const range = monthRange(query.month);
    if (query.compareStation) {
      const ok = await prisma.station.count({ where: { tenantId: actor.tenantId, id: query.compareStation, ...(orgId ? { organizationId: orgId } : {}) } });
      if (!ok) throw new DomainError(404, "not_found", "Station not found.");
    }
    const [pnl, months] = await Promise.all([
      profitAndLoss({ tenantId: actor.tenantId, ...range, by: query.by === "trip" && orgId ? "none" : query.by, stationIds }),
      profitAndLossByMonth({ tenantId: actor.tenantId, month: query.month, count: query.compareMonths, stationIds: query.compareStation ? [query.compareStation] : stationIds }),
    ]);
    return { month: query.month, ...range, by: query.by, blocks: pnl.blocks, total: pnl.total, months, compareStation: query.compareStation ?? null };
  },
});
