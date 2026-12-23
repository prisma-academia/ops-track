import { prisma } from "@/lib/db/client";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { SLA_HOURS } from "@/lib/support/desk";
import { SupportDesk } from "./desk";

export const dynamic = "force-dynamic";

/** CON-009: the support desk: tickets from the in-app Help page, e-mail and WhatsApp. */
export default async function SupportPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_TENANTS_READ.key);
  const [staff, tenants] = await Promise.all([
    prisma.platformUser.findMany({ where: { status: "ACTIVE" }, select: { id: true, firstName: true, lastName: true, email: true }, orderBy: { email: "asc" } }),
    prisma.tenant.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const sla = Object.entries(SLA_HOURS)
    .map(([p, h]) => `${p.toLowerCase()} ${h.firstResponse} h / ${h.resolution} h`)
    .join(" · ");
  return (
    <div className="space-y-6">
      <div>
        <PageHeader title="Support desk" />
        <p className="-mt-4 text-sm text-muted-foreground">
          Tickets from the in-app Help page, e-mail and WhatsApp. Replies go back the way the ticket came; internal notes stay here. Targets (first answer / resolved): {sla}.
        </p>
      </div>
      <SupportDesk
        viewerId={actor.userId}
        canWrite={hasPermission(actor, PERMISSIONS.PLATFORM_TENANTS_WRITE.key)}
        staff={staff.map((s) => ({ id: s.id, name: `${s.firstName ?? ""} ${s.lastName ?? ""}`.trim() || s.email }))}
        tenants={tenants}
        initialQuery={typeof q === "string" ? q.slice(0, 80) : ""}
      />
    </div>
  );
}
