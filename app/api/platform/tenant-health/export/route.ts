import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { csvFilename, csvStreamResponse } from "@/lib/format/csv";
import { TENANT_HEALTH_CSV_HEADER, loadTenantHealthTable, tenantHealthCsvRow } from "@/lib/platform/tenant-health";

/** PLAT-001 (US-1.3): the tenant health table as CSV (audited). */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  rateLimit: { name: "table-export", limit: 20, windowSeconds: 15 * 60 },
  handler: async ({ actor, meta }) => {
    const rows = await loadTenantHealthTable();
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "tenant_health.export", targetType: "Tenant", after: { rows: rows.length }, ip: meta.ip, userAgent: meta.userAgent });
    async function* cells() {
      for (const r of rows) yield tenantHealthCsvRow(r);
    }
    return csvStreamResponse(csvFilename("tenant-health"), TENANT_HEALTH_CSV_HEADER, cells());
  },
});
