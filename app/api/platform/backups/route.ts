import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { backupsOverview } from "@/lib/ops/backups";

/** OPS-008: newest database backup (age, size), the restore-drill log and whether a drill is due. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  handler: async () => backupsOverview(),
});
