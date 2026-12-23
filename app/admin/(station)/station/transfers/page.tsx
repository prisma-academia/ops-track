import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { TransfersBoard } from "@/components/station/transfers/transfers-board";

/** INV-003 (US-5.6): stock moved between the tenant's own stations. */
export default async function TransfersPage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_STATIONS_READ.key, "STATION");
  return (
    <div className="space-y-6">
      <PageHeader title="Transfers" />
      <TransfersBoard canOperate={hasPermission(actor, PERMISSIONS.TENANT_STATION_DAY_OPERATE.key)} isOwner={actor.isOwner} />
    </div>
  );
}
