import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { AiOpsPanel } from "./panel";

export const dynamic = "force-dynamic";

/** CON-013: AI ops: usage and cost per workspace, credits, and the AI switch. */
export default async function AiOpsPage() {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_ACTIVITY_READ.key);
  return (
    <div className="space-y-6">
      <div>
        <PageHeader title="AI ops" />
        <p className="-mt-4 text-sm text-muted-foreground">
          What AI costs and who uses it. Only metering is stored (tokens, cost, time, success), never what was asked or answered. Pausing a workspace here uses the AI kill switch on the Operations page.
        </p>
      </div>
      <AiOpsPanel canPause={hasPermission(actor, PERMISSIONS.PLATFORM_SETTINGS_WRITE.key)} />
    </div>
  );
}
