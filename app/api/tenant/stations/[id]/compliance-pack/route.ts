import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { addDays, businessDateOf, daysBetween, zBusinessDate } from "@/lib/shared/time";
import { compliancePack, litreTestCsv } from "@/lib/station/litre-tests";

/** STN-011 (US-16.1): the station's compliance pack for a period (default: the last 90 days); `format=csv` downloads the litre-test log. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  query: z.object({ from: zBusinessDate().optional(), to: zBusinessDate().optional(), format: z.enum(["json", "csv"]).optional() }),
  handler: async ({ actor, params, query, meta }) => {
    const to = query.to ?? businessDateOf(new Date());
    const from = query.from ?? addDays(to, -89);
    if (daysBetween(from, to) < 0 || daysBetween(from, to) > 366) throw new DomainError(400, "validation_error", "Choose a period of up to a year, start before end.");
    const pack = await compliancePack(actor.tenantId, params.id, { from, to });
    if (query.format !== "csv") return pack;
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "compliance_pack.exported", targetType: "Station", targetId: params.id, after: { from, to, rows: pack.litreTests.tests.length }, ip: meta.ip, userAgent: meta.userAgent });
    const name = `litre-tests-${(pack.station.code ?? "station").replace(/[^A-Za-z0-9-]/g, "")}-${from}-to-${to}.csv`;
    return new Response(litreTestCsv(pack), { status: 200, headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
  },
});
