import { requireTransporterPage } from "@/lib/auth/transporter-guard";
import { SessionsDevices } from "@/components/profile/sessions-devices";
import { PartnerShell } from "../_components/partner-shell";

export const metadata = { title: "Sign-ins" };

/** FLT-012 follow-up: where this portal login is signed in, with sign out per device or everywhere else. */
export default async function PartnerAccountPage() {
  const actor = await requireTransporterPage();
  return (
    <PartnerShell actor={actor} title="Sign-ins">
      <SessionsDevices apiBase="/api/partner" />
    </PartnerShell>
  );
}
