import { redirect } from "next/navigation";
import { loadPortalPage } from "@/lib/client-portal/portal-context";
import { listMembers } from "@/lib/client-portal/members";
import { clientCan } from "@/lib/auth/permissions";
import { PortalShell } from "../_components/portal-shell";
import { MembersManager } from "./members-manager";

export const metadata = { title: "Users" };

/** COM-003 (US-11.6): the people on this account and what each may do. */
export default async function ClientUsersPage() {
  const { actor, tenant, postpaid } = await loadPortalPage();
  if (!clientCan(actor, "users")) redirect("/dashboard");
  const members = await listMembers(actor.tenantId, actor.clientId);
  return (
    <PortalShell actor={actor} title={tenant.name} postpaid={postpaid}>
      <MembersManager initial={members} selfMemberId={actor.memberId} />
    </PortalShell>
  );
}
