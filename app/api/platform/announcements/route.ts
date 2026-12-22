import { prisma } from "@/lib/db/client";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { AnnouncementInput } from "@/lib/platform/announcements";

/** CON-005: console list of announcements (live, scheduled, ended, archived). */
export async function GET() {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_TENANTS_READ.key);
    const rows = await prisma.announcement.findMany({
      orderBy: { startsAt: "desc" },
      take: 200,
      include: { createdBy: { select: { email: true } }, _count: { select: { dismissals: true } } },
    });
    return ok(rows.map(({ createdBy, _count, ...a }) => ({ ...a, createdBy: createdBy.email, dismissals: _count.dismissals })));
  } catch (e) {
    return handleError(e);
  }
}

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
    const body = AnnouncementInput.parse(await request.json());
    if (body.endsAt && body.endsAt <= body.startsAt) throw new DomainError(400, "validation_error", "The end must be after the start.");
    const a = await prisma.announcement.create({ data: { ...body, linkUrl: body.linkUrl || null, linkLabel: body.linkLabel || null, endsAt: body.endsAt ?? null, createdById: actor.userId } });
    const meta = requestMeta(request);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "announcement.create", tenantId: null, targetType: "Announcement", targetId: a.id, after: { title: a.title, audience: a.audience, startsAt: a.startsAt, endsAt: a.endsAt } as object, ip: meta.ip, userAgent: meta.userAgent });
    return ok(a);
  } catch (e) {
    return handleError(e);
  }
}
