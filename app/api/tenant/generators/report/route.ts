import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { resolveActiveOrgIdFromCookie } from "@/lib/auth/org-scope";
import { generatorMonthlyReport, generatorReportCsv, GeneratorReportQuery } from "@/lib/station/generators";

/**
 * STN-013: the monthly power report (default this month): per station and
 * generator, runs, hours, outage hours, fuel and cost, litres per hour, and
 * power cost per litre sold. `format=csv` downloads it. Respects the scope chip.
 */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  query: GeneratorReportQuery,
  handler: async ({ actor, query, meta }) => {
    const orgId = await resolveActiveOrgIdFromCookie(actor);
    const report = await generatorMonthlyReport(actor, { month: query.month, stationId: query.stationId ?? null, orgId });
    if (query.format !== "csv") return report;
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "generator.report_exported", targetType: "Tenant", targetId: actor.tenantId, after: { month: report.month, stationId: query.stationId ?? null, stations: report.stations.length }, ip: meta.ip, userAgent: meta.userAgent });
    return new Response(generatorReportCsv(report), { status: 200, headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="power-report-${report.month}.csv"`, "cache-control": "no-store" } });
  },
});
