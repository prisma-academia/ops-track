import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { csvFilename, csvStreamResponse } from "@/lib/format/csv";
import { campaignForExport, campaignMessagesCsvRows, MESSAGE_LOG_CSV_HEADER, MessageLogQuery } from "@/lib/comms/broadcast-log";

const ExportQuery = MessageLogQuery.omit({ cursor: true, limit: true });

/**
 * CON-006: a broadcast's messages as CSV (streamed). Without a status filter
 * only failed and skipped messages are exported, for follow-up. It holds
 * people's contacts, so the export is audited.
 */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  query: ExportQuery,
  handler: async ({ actor, params, query, meta }) => {
    const campaign = await campaignForExport(params.id);
    const filter = query.status ? query : { ...query, only: "problems" as const };
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "broadcast.messages.export", targetType: "CommsCampaign", targetId: campaign.id, after: filter, ip: meta.ip, userAgent: meta.userAgent });
    return csvStreamResponse(csvFilename(`broadcast-${campaign.name}`), MESSAGE_LOG_CSV_HEADER, campaignMessagesCsvRows(campaign.id, filter));
  },
});
