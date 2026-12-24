import { redirect } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { listExceptions } from "@/lib/exceptions/inbox";
import { fleetExceptions } from "@/lib/exceptions/fleet";
import { pendingDriverCashApprovals } from "@/lib/fleet/driver-cash-approvals";
import { loadWorkspaceAccess } from "@/lib/workspace/nav-server";
import { ExceptionsInbox } from "./inbox";

export const metadata = { title: "Exceptions" };

/**
 * EXC-001: one inbox for variances, cash gaps, faults and incidents, with
 * owner, severity and deadline; plus trip incidents and expiring documents
 * when the tenant runs a fleet (listed here, handled on their own pages), and
 * (Q12) driver cash settlements waiting for a second approver.
 */
export default async function ExceptionsPage() {
  const actor = await requireTenantPage();
  const access = await loadWorkspaceAccess(actor);
  const station = access.hasStation && hasPermission(actor, PERMISSIONS.TENANT_TICKETS_READ.key);
  const fleet = access.hasFleet && (actor.isOwner || access.fleetPermissions.has(PERMISSIONS.TENANT_FLEET_TRANSPORTS_READ.key) || access.fleetPermissions.has(PERMISSIONS.TENANT_FLEET_TRUCKS_READ.key));
  // Q12 follow-up: driver cash settlements waiting for a second person, for those who can approve them.
  const approver = access.hasFleet && (actor.isOwner || access.fleetPermissions.has(PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key));
  if (!station && !fleet && !approver) redirect("/admin/command/today");
  const [inbox, fleetItems, cashApprovals, staff] = await Promise.all([
    station ? listExceptions({ tenantId: actor.tenantId, userId: actor.userId, orgId: await resolveActiveOrgId(actor) }) : Promise.resolve(null),
    fleet ? fleetExceptions(actor.tenantId) : Promise.resolve([]),
    approver ? pendingDriverCashApprovals(actor.tenantId) : Promise.resolve([]),
    station
      ? prisma.tenantUser.findMany({
          where: { tenantId: actor.tenantId, status: "ACTIVE", activeModules: { has: "STATION" } },
          select: { id: true, firstName: true, lastName: true },
          orderBy: { firstName: "asc" },
        })
      : Promise.resolve([]),
  ]);
  return (
    <ExceptionsInbox
      items={JSON.parse(JSON.stringify(inbox?.items ?? []))}
      fleetItems={JSON.parse(JSON.stringify([...fleetItems, ...cashApprovals]))}
      counts={inbox?.counts ?? { total: 0, overdue: 0, awaitingVerification: 0 }}
      staff={staff}
      me={actor.userId}
      canAct={station && hasPermission(actor, PERMISSIONS.TENANT_TICKETS_WRITE.key)}
      now={new Date().toISOString()}
    />
  );
}
