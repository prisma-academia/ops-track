import { redirect } from "next/navigation";
import { requireTransporterPage } from "@/lib/auth/transporter-guard";
import { transporterCan } from "@/lib/auth/transporter-actor";
import { listTransporterMembers } from "@/lib/fleet/transporter-portal/members";
import { TransporterMembersManager } from "@/components/fleet/transporter-members-manager";
import { PartnerShell } from "../_components/partner-shell";

export const metadata = { title: "People" };

/** FLT-012: a portal admin invites colleagues, changes roles and switches logins off. */
export default async function PartnerUsersPage() {
  const actor = await requireTransporterPage();
  if (!transporterCan(actor, "users")) redirect("/partner");
  const members = await listTransporterMembers(actor.tenantId, actor.transporterId);
  return (
    <PartnerShell actor={actor} title="People">
      <TransporterMembersManager initial={members} basePath="/api/partner/members" selfMemberId={actor.userId} intro="They get an e-mail with a link to set their own password. Each person signs in with their own e-mail." />
    </PartnerShell>
  );
}
