import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { OperationsConsole } from "./operations-console";
import { HealthStrip } from "./health-strip";

export const dynamic = "force-dynamic";

/** CON-011: background queue, scheduled jobs, webhooks, switches and maintenance. */
export default async function OperationsPage() {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_ACTIVITY_READ.key);
  return (
    <div className="space-y-6 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Operations</h1>
        <p className="text-sm text-muted-foreground">
          Background queue, scheduled jobs, payment webhooks, switches and maintenance mode. Every action is recorded in the audit log.
        </p>
      </div>
      <HealthStrip />
      <OperationsConsole
        canWrite={hasPermission(actor, PERMISSIONS.PLATFORM_SETTINGS_WRITE.key)}
        canReplay={hasPermission(actor, PERMISSIONS.PLATFORM_BILLING_WRITE.key)}
      />
    </div>
  );
}
