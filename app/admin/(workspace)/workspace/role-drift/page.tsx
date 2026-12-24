import { redirect } from "next/navigation";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { canManageFleetUsers, canManageStationUsers } from "@/lib/auth/membership";
import { roleDriftReport } from "@/lib/auth/role-drift";
import { PageHeader } from "@/components/shell";
import { RoleDriftView } from "./role-drift-view";

export const dynamic = "force-dynamic";

/**
 * ID-007 (US-2.6): users whose permissions no longer match the role template
 * they were given. Templates never push changes to users (copy-at-assignment);
 * this is where an admin re-applies one deliberately, after seeing the diff.
 */
export default async function RoleDriftPage({ searchParams }: { searchParams: Promise<{ module?: string }> }) {
  const actor = await requireTenantPage();
  if (!canManageStationUsers(actor) && !canManageFleetUsers(actor)) redirect("/admin/fleet/unauthorized");
  const { module: m } = await searchParams;
  const only = m === "STATION" || m === "FLEET" ? m : undefined;
  const report = await roleDriftReport(actor, { module: only });
  return (
    <div className="space-y-6">
      <PageHeader title="Role drift" />
      <p className="-mt-4 max-w-3xl text-sm text-muted-foreground">
        People whose permissions differ from the role they were given, because someone changed their permissions by hand or the role was edited later.
        Editing a role never changes the people who already have it. Re-apply a role here to bring one person back in line.
      </p>
      <RoleDriftView rows={report.rows} counts={report.counts} modes={report.modes} module={only ?? null} />
    </div>
  );
}
