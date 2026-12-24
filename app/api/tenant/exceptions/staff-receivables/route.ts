import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { resolveActiveOrgIdFromCookie } from "@/lib/auth/org-scope";
import { tenantScope } from "@/lib/db/repositories";
import { staffReceivables, staffReceivablesCsv, StaffReceivablesQuery } from "@/lib/exceptions/staff-receivables";

/**
 * EXC-001 (US-4.4): staff receivables per attendant. Cash shortages resolved
 * as "charge to staff", grouped by the person who owes them: verified and
 * awaiting verification, with each exception behind the total. By resolution
 * date (default the last 90 days); one station, or the scope chip.
 * `format=csv` downloads it (audited).
 *
 * R2-2 (owner decision 2026-12-24): what each person owes is for people who
 * approve station days, and owners, the same as attendant scorecards (Q26).
 */
export const GET = defineRoute({
  auth: {
    kind: "tenant",
    permission: PERMISSIONS.TENANT_STATION_DAY_APPROVE.key,
    module: "STATION",
    forbiddenMessage: "Staff receivables are for supervisors who approve station days, and owners.",
  },
  query: StaffReceivablesQuery,
  handler: async ({ actor, query, meta }) => {
    const orgId = await resolveActiveOrgIdFromCookie(actor);
    const register = await staffReceivables(tenantScope(), { from: query.from, to: query.to, stationId: query.stationId ?? null, userId: query.userId ?? null, orgId });
    if (query.format !== "csv") return register;
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "exception.staff_receivables_exported", targetType: "Tenant", targetId: actor.tenantId, after: { from: register.from, to: register.to, stationId: query.stationId ?? null, people: register.lines.length }, ip: meta.ip, userAgent: meta.userAgent });
    return new Response(staffReceivablesCsv(register.lines), { status: 200, headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="staff-receivables-${register.from}-to-${register.to}.csv"`, "cache-control": "no-store" } });
  },
});
