import { redirect } from "next/navigation";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { loadWorkspaceAccess } from "@/lib/workspace/nav-server";
import { mergedPageModules } from "@/lib/workspace/nav";
import { TENANT_HOME } from "@/lib/workspace/routes";
import { PageHeader } from "@/components/shell";
import { ModuleTabs, pickModule } from "@/components/workspace/module-tabs";
import { FleetActivity } from "./fleet-activity";
import { StationActivity } from "./station-activity";

export const dynamic = "force-dynamic";
export const metadata = { title: "Activity & Audit" };

type Params = {
  module?: string;
  action?: string;
  date?: string;
  from?: string;
  to?: string;
  userId?: string;
  stationId?: string;
  status?: string;
  page?: string;
  take?: string;
};

/**
 * UX-003 follow-up: one Workspace Activity page for every tenant. It replaces
 * `/admin/activity` (fleet) and `/admin/station/activity`, which redirect
 * here with `?module=`. Each half keeps its own page guard and filters.
 */
export default async function WorkspaceActivityPage({ searchParams }: { searchParams: Promise<Params> }) {
  const actor = await requireTenantPage();
  const modules = mergedPageModules("activity", await loadWorkspaceAccess(actor));
  const active = pickModule(modules, (await searchParams).module);
  if (!active) redirect(`${TENANT_HOME}?error=unauthorized`);

  return (
    <div className="space-y-4">
      <PageHeader title={modules.length > 1 ? "Activity & Audit" : active === "FLEET" ? "Fleet Activity" : "Station Activity"} />
      <ModuleTabs basePath="/admin/workspace/activity" modules={modules} active={active} label="Activity by module" />
      {active === "FLEET" ? <FleetActivity searchParams={searchParams} /> : <StationActivity searchParams={searchParams} />}
    </div>
  );
}
