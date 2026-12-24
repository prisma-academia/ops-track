import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { ReorderBoard } from "@/components/station/forecast/reorder-board";

/** INV-004 (US-5.5, AX-4): days of cover and reorder suggestions per tank. */
export default async function ReorderPage() {
  await requireTenantPage(PERMISSIONS.TENANT_STATIONS_READ.key, "STATION");
  return (
    <div className="space-y-6">
      <PageHeader title="Days of cover" />
      <p className="text-sm text-muted-foreground">How long each tank lasts at the current rate of sales, and when and how much to order so stations don&apos;t run dry or overstock.</p>
      <ReorderBoard />
    </div>
  );
}
