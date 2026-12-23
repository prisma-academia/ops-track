import { WorkspaceBlocked } from "@/components/tenant/workspace-notice";
import { loadTenantPageContext } from "@/lib/db/page-context";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { globalMaintenance } from "@/lib/ops/flags";
import { getTranslations } from "next-intl/server";

export default async function MaintenancePage() {
  const t = await getTranslations("maintenance");
  const page = await loadTenantPageContext();
  const settings = page.tenant ? parseTenantSettings(page.tenant.settingsJson) : null;
  // CON-011: platform-wide maintenance first, then this workspace's own.
  const platformMessage = await globalMaintenance();
  const inMaintenance = !!platformMessage || !!settings?.maintenanceMode;
  const title = inMaintenance ? "Under maintenance" : t("title");
  const body = platformMessage ?? (settings?.maintenanceMode ? settings.maintenanceMessage : t("body"));

  return <WorkspaceBlocked title={title} body={body} />;
}
