import { redirect } from "next/navigation";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { loadWorkspaceAccess } from "@/lib/workspace/nav-server";
import { mergedPageModules } from "@/lib/workspace/nav";
import { TENANT_HOME } from "@/lib/workspace/routes";
import { ModuleTabs, pickModule } from "@/components/workspace/module-tabs";
import { FleetNotifications } from "./fleet-notifications";
import { StationNotifications } from "./station-notifications";

export const dynamic = "force-dynamic";
export const metadata = { title: "Notifications" };

/**
 * UX-003 follow-up: one Workspace Notifications page for every tenant. It
 * replaces `/admin/notifications` (fleet) and `/admin/station/notifications`,
 * which redirect here with `?module=`. Each half keeps its own page guard,
 * channel settings and message history (they stay per module).
 */
export default async function WorkspaceNotificationsPage({ searchParams }: { searchParams: Promise<{ module?: string }> }) {
  const actor = await requireTenantPage();
  const modules = mergedPageModules("notifications", await loadWorkspaceAccess(actor));
  const active = pickModule(modules, (await searchParams).module);
  if (!active) redirect(`${TENANT_HOME}?error=unauthorized`);

  return (
    <div>
      <ModuleTabs basePath="/admin/workspace/notifications" modules={modules} active={active} label="Notifications by module" />
      {active === "FLEET" ? <FleetNotifications /> : <StationNotifications />}
    </div>
  );
}
