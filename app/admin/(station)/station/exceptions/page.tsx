import { redirect } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { listExceptions } from "@/lib/exceptions/inbox";
import { ExceptionsInbox } from "./inbox";

export const metadata = { title: "Exceptions" };

/** EXC-001: one inbox for variances, cash gaps, faults and incidents, with owner, severity and deadline. */
export default async function ExceptionsPage() {
  const actor = await requireTenantPage(undefined, "STATION");
  if (!hasPermission(actor, PERMISSIONS.TENANT_TICKETS_READ.key)) redirect("/admin/station");
  const { items, counts } = await listExceptions({ tenantId: actor.tenantId, userId: actor.userId, orgId: await resolveActiveOrgId(actor) });
  const staff = await prisma.tenantUser.findMany({
    where: { tenantId: actor.tenantId, status: "ACTIVE", activeModules: { has: "STATION" } },
    select: { id: true, firstName: true, lastName: true },
    orderBy: { firstName: "asc" },
  });
  return (
    <ExceptionsInbox
      items={JSON.parse(JSON.stringify(items))}
      counts={counts}
      staff={staff}
      me={actor.userId}
      canAct={hasPermission(actor, PERMISSIONS.TENANT_TICKETS_WRITE.key)}
    />
  );
}
