import type { Metadata } from "next";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { loadTenantHealthTable, ON_TIME_WINDOW_DAYS } from "@/lib/platform/tenant-health";
import { TenantHealthTable } from "./health-table";

export const metadata: Metadata = { title: "Tenant health" };
export const dynamic = "force-dynamic";

/** PLAT-001 (US-1.3): which workspaces are healthy, idle or in trouble, in one sortable table. */
export default async function TenantHealthPage() {
  await requirePlatformPage(PERMISSIONS.PLATFORM_TENANTS_READ.key);
  const rows = await loadTenantHealthTable();
  return (
    <div className="space-y-6">
      <PageHeader title="Tenant health" />
      <p className="max-w-3xl text-sm text-muted-foreground">
        Every active or suspended workspace with its health score (the same as on its Overview tab), last activity, station days submitted on time over the last{" "}
        {ON_TIME_WINDOW_DAYS} days (by noon the next day), errors in the last 7 days, AI use in the last 30 days and usage. Click a column to sort; open a workspace for the full picture.
      </p>
      <TenantHealthTable rows={rows} />
    </div>
  );
}
