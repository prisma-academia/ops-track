import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { listApprovals } from "@/lib/platform/four-eyes";
import { PageHeader } from "@/components/shell";
import { ApprovalsCard } from "../tenants/[id]/tenant-360";

export const dynamic = "force-dynamic";

/** CON-003: four-eyes requests across workspaces (pending first). */
export default async function ApprovalsPage() {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_TENANTS_READ.key);
  const [pending, recent] = await Promise.all([listApprovals({ status: "PENDING", take: 100 }), listApprovals({ take: 50 })]);
  const decided = recent.filter((a) => a.status !== "PENDING");
  // The server checks each kind's own permission (tenants:write, or users:write for staff role changes).
  const canWrite = hasPermission(actor, PERMISSIONS.PLATFORM_TENANTS_WRITE.key) || hasPermission(actor, PERMISSIONS.PLATFORM_USERS_WRITE.key);
  return (
    <div className="space-y-6">
      <div>
        <PageHeader title="Approvals" />
        <p className="-mt-4 text-sm text-muted-foreground">Destructive console actions and staff role changes wait here for a second staff member.</p>
      </div>
      {pending.length === 0 ? (
        <p className="rounded-lg border border-border p-6 text-center text-sm text-muted-foreground">Nothing is waiting for approval.</p>
      ) : (
        <ApprovalsCard approvals={pending} viewerId={actor.userId} canWrite={canWrite} showTenant />
      )}
      {decided.length > 0 ? <ApprovalsCard approvals={decided} viewerId={actor.userId} canWrite={false} showTenant /> : null}
    </div>
  );
}
