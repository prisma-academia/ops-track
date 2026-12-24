import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { PARTITION_MONTHS_AHEAD, PARTITION_ROW_THRESHOLD, partitionStatus } from "@/lib/maintenance/partitions";

/**
 * DM-010: the large append-only tables: estimated rows, size, whether they are
 * partitioned yet, their newest monthly partition, and whether one has passed
 * the conversion threshold (the same figures as the Backups page card).
 */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  handler: async () => ({ threshold: PARTITION_ROW_THRESHOLD, monthsAhead: PARTITION_MONTHS_AHEAD, tables: await partitionStatus() }),
});
