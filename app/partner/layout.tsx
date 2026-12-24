import { FormatProvider } from "@/components/format-provider";
import { WorkspaceBlocked } from "@/components/tenant/workspace-notice";
import { DEFAULT_FORMAT_PREFS } from "@/lib/format";
import { tenantFormatPrefs } from "@/lib/format/tenant";
import { requireExistingTenant } from "@/lib/auth/tenant-page";
import { loadTenantGate } from "@/lib/tenant/gate-cache";

export const metadata = { title: { default: "Transporter portal", template: "%s · Transporter portal" } };

/**
 * FLT-012 (US-10.3): the transporter portal, on the workspace host at
 * /partner. Its own sign-in and session (TRANSPORTER); a workspace without
 * the fleet module has no portal.
 */
export default async function PartnerLayout({ children }: { children: React.ReactNode }) {
  const page = await requireExistingTenant();
  if (page.mode === "tenant" && page.tenant) {
    const gate = await loadTenantGate(page.tenant.id);
    if (gate && !gate.activeModules.includes("FLEET")) {
      return <WorkspaceBlocked title="Transporter portal is off" body="This workspace doesn't run fleet operations, so there is no transporter portal. Contact the company you haul for." />;
    }
  }
  const prefs = page.tenant ? await tenantFormatPrefs(page.tenant.id) : DEFAULT_FORMAT_PREFS;
  return <FormatProvider prefs={prefs}>{children}</FormatProvider>;
}
