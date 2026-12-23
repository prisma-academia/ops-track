import { loadPortalPage } from "@/lib/client-portal/portal-context";
import { SessionsDevices } from "@/components/profile/sessions-devices";
import { PortalShell } from "../_components/portal-shell";

export const metadata = { title: "Security" };

/**
 * ID-003 (US-2.8): the client portal's account security page: where this
 * login is signed in (browsers and app installs), with sign out per row and
 * "sign out everywhere else". Every portal role can manage its own sign-ins.
 */
export default async function ClientSecurityPage() {
  const { actor, tenant, postpaid } = await loadPortalPage();
  return (
    <PortalShell actor={actor} title={tenant.name} postpaid={postpaid}>
      <SessionsDevices apiBase="/api/client" />
    </PortalShell>
  );
}
