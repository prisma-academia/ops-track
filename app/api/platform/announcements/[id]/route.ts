import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { AnnouncementInput } from "@/lib/platform/announcements";

const Body = z.union([z.object({ action: z.enum(["archive", "end-now"]) }), AnnouncementInput]);

/** CON-005: edit an announcement, end it now, or archive it. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
    const { id } = await params;
    const existing = await prisma.announcement.findUnique({ where: { id } });
    if (!existing) throw new DomainError(404, "not_found", "Announcement not found.");
    const body = Body.parse(await request.json());
    const now = new Date();
    const data =
      "action" in body
        ? body.action === "archive"
          ? { archivedAt: now }
          : { endsAt: now }
        : { ...body, linkUrl: body.linkUrl || null, linkLabel: body.linkLabel || null, endsAt: body.endsAt ?? null };
    if (!("action" in body) && body.endsAt && body.endsAt <= body.startsAt) throw new DomainError(400, "validation_error", "The end must be after the start.");
    const a = await prisma.announcement.update({ where: { id }, data });
    const meta = requestMeta(request);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "action" in body ? `announcement.${body.action}` : "announcement.update", tenantId: null, targetType: "Announcement", targetId: id, before: { title: existing.title, endsAt: existing.endsAt } as object, after: { title: a.title, endsAt: a.endsAt, archivedAt: a.archivedAt } as object, ip: meta.ip, userAgent: meta.userAgent });
    return ok(a);
  } catch (e) {
    return handleError(e);
  }
}
