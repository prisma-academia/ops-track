import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { AnnouncementInput, changeAnnouncement, findAnnouncement } from "@/lib/platform/announcements";

const Body = z.union([z.object({ action: z.enum(["archive", "end-now"]) }), AnnouncementInput]);

/** CON-005: edit an announcement, end it now, or archive it. */
export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: Body,
  handler: async ({ actor, params, body, meta }) => {
    const id = params.id;
    const existing = await findAnnouncement(id);
    const a = await changeAnnouncement(id, body);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "action" in body ? `announcement.${body.action}` : "announcement.update", tenantId: null, targetType: "Announcement", targetId: id, before: { title: existing.title, endsAt: existing.endsAt } as object, after: { title: a.title, endsAt: a.endsAt, archivedAt: a.archivedAt } as object, ip: meta.ip, userAgent: meta.userAgent });
    return a;
  },
});
