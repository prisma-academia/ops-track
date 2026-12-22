import { prisma } from "@/lib/db/client";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { AnnouncementsManager } from "./announcements-manager";

async function loadAnnouncements() {
  const [rows, plans] = await Promise.all([
    prisma.announcement.findMany({ orderBy: { startsAt: "desc" }, take: 200, include: { createdBy: { select: { email: true } }, _count: { select: { dismissals: true } } } }),
    prisma.billingPlan.findMany({ select: { code: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const now = Date.now();
  const items = rows.map((a) => ({
    id: a.id,
    title: a.title,
    body: a.body,
    tone: a.tone,
    placement: a.placement,
    audience: a.audience as Record<string, unknown>,
    linkUrl: a.linkUrl,
    startsAt: a.startsAt.toISOString(),
    endsAt: a.endsAt?.toISOString() ?? null,
    dismissible: a.dismissible,
    dismissals: a._count.dismissals,
    createdBy: a.createdBy.email,
    state: a.archivedAt ? "Archived" : a.startsAt.getTime() > now ? "Scheduled" : a.endsAt && a.endsAt.getTime() <= now ? "Ended" : "Live",
  }));
  return { items, plans };
}

/** CON-005: in-app banners for segments of tenants. */
export default async function AnnouncementsPage() {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_TENANTS_READ.key);
  const { items, plans } = await loadAnnouncements();
  return (
    <div className="space-y-6">
      <PageHeader title="Announcements & what's new" />
      <p className="text-sm text-muted-foreground">Banners shown at the top of tenant workspaces. Target by plan, subscription status, module, specific tenants or owners only; leave everything empty to reach everyone.</p>
      <AnnouncementsManager items={items} plans={plans} canWrite={hasPermission(actor, PERMISSIONS.PLATFORM_SETTINGS_WRITE.key)} />
    </div>
  );
}
