import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { AnnouncementInput, createAnnouncement, listConsoleAnnouncements } from "@/lib/platform/announcements";

/** CON-005: console list of announcements (live, scheduled, ended, archived). */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async () => listConsoleAnnouncements(),
});

export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: AnnouncementInput,
  handler: async ({ actor, body, meta }) => {
    const a = await createAnnouncement(body, actor.userId);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "announcement.create", tenantId: null, targetType: "Announcement", targetId: a.id, after: { title: a.title, audience: a.audience, startsAt: a.startsAt, endsAt: a.endsAt } as object, ip: meta.ip, userAgent: meta.userAgent });
    return a;
  },
});
