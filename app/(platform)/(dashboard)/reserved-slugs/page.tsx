import { requirePlatformPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { listReservedSlugs } from "@/lib/tenant/reserved-slugs";
import { ReservedSlugsPanel } from "./panel";

/** SEC-016: workspace addresses blocked from self-serve sign-up and the console. */
export default async function ReservedSlugsPage() {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_TENANTS_READ.key);
  const rows = await listReservedSlugs();
  const canWrite = hasPermission(actor, PERMISSIONS.PLATFORM_TENANTS_WRITE.key);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title="Reserved addresses" />
      <p className="text-sm text-muted-foreground">
        Workspace addresses nobody can take, from sign-up or from the console: brand names, look-alikes of a customer&apos;s
        address, or a name held for a deal in progress. Addresses that look like a brand or an official name are already
        refused on self-serve sign-up; staff can still create them from the console after checking the customer.
      </p>
      <ReservedSlugsPanel
        rows={rows.map((r) => ({ slug: r.slug, reason: r.reason, createdAt: r.createdAt.toISOString() }))}
        canWrite={canWrite}
      />
    </div>
  );
}
