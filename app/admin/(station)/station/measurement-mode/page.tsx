import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { MeasurementModeBoard } from "@/components/station/measurement-mode-board";

/** STN-010 (W1): dips vs meters per station, and the guided move from dip to meter. */
export default async function MeasurementModePage() {
  await requireTenantPage(PERMISSIONS.TENANT_STATION_DAY_APPROVE.key, "STATION");
  return (
    <div className="space-y-6">
      <PageHeader title="Dip vs meter" />
      <p className="text-sm text-muted-foreground">How each station&apos;s dips compare with its pump meters on approved days, and whether it can move to the next way of measuring sales.</p>
      <MeasurementModeBoard />
    </div>
  );
}
