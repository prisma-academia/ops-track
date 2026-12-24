import { prisma } from "@/lib/db/client";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { SecurityAuditPanel } from "./panel";

/** CON-012: platform audit log, impersonation log, sign-ins and data subject requests. */
export default async function SecurityAuditPage() {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_ACTIVITY_READ.key);
  const tenants = await prisma.tenant.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } });
  return (
    <div className="space-y-6">
      <PageHeader title="Security & audit" />
      <p className="text-sm text-muted-foreground">Every recorded action is permanent: the database refuses edits and deletions. Filter and download the log, record support sessions (the workspace owners are told), check failed sign-ins, lockouts and signed-in staff, and track people&apos;s requests for a copy or deletion of their data (answer within 30 days).</p>
      <SecurityAuditPanel tenants={tenants} canWrite={hasPermission(actor, PERMISSIONS.PLATFORM_TENANTS_WRITE.key)} meId={actor.userId} isSuperAdmin={actor.isSuperAdmin} />
    </div>
  );
}
