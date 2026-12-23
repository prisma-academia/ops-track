import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { csvFilename, csvStreamResponse } from "@/lib/format/csv";
import { tenantFormatPrefs } from "@/lib/format/tenant";
import { analyticsCsvRows, ANALYTICS_CSV_HEADER } from "@/lib/client-portal/analytics";

/** COM-004: use per vehicle over the analytics window (litres, spend, L/100 km, flags) as CSV. */
export const GET = defineRoute({
  auth: { kind: "client", can: "billing" },
  handler: async ({ actor, meta }) => {
    const { timeZone } = await tenantFormatPrefs(actor.tenantId);
    await audit({ actorType: "CLIENT", actorId: actor.loginId, tenantId: actor.tenantId, action: "client.analytics.exported", targetType: "Client", targetId: actor.clientId, ip: meta.ip, userAgent: meta.userAgent });
    return csvStreamResponse(csvFilename("fleet-analytics"), ANALYTICS_CSV_HEADER, analyticsCsvRows(actor.tenantId, actor.clientId, timeZone));
  },
});
