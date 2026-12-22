import { describe, expect, it } from "vitest";
import type { TenantActor } from "@/lib/auth/permissions";
import { announcementsFor, dismissAnnouncement } from "@/lib/platform/announcements";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

describe("CON-005 announcements", () => {
  it("shows live banners to the matching tenants and remembers dismissals per user", async () => {
    const staff = await runWithContext({ mode: "platform", tenantId: null }, () => prisma.platformUser.create({ data: { email: `${uniq("p")}@example.com`, passwordHash: "x" } as never }));
    const t = await makeTenant("Banner Fuels");
    const other = await makeTenant("Other Fuels");
    const hour = 3_600_000;
    const now = Date.now();
    const mk = (title: string, extra: Record<string, unknown> = {}) =>
      runWithContext({ mode: "platform", tenantId: null }, () =>
        prisma.announcement.create({ data: { title, body: "Body text", startsAt: new Date(now - hour), createdById: staff.id, ...extra } as never }),
      );
    const live = await mk(`Live ${uniq("a")}`, { audience: { tenantIds: [t.id] } });
    await mk(`Future ${uniq("a")}`, { audience: { tenantIds: [t.id] }, startsAt: new Date(now + hour) });
    await mk(`Ended ${uniq("a")}`, { audience: { tenantIds: [t.id] }, endsAt: new Date(now - 60_000) });
    await mk(`Other ${uniq("a")}`, { audience: { tenantIds: [other.id] } });
    const pinned = await mk(`Pinned ${uniq("a")}`, { audience: { tenantIds: [t.id] }, dismissible: false, tone: "CRITICAL" });
    const note = await mk(`Changelog ${uniq("a")}`, { audience: { tenantIds: [t.id] }, placement: "CHANGELOG" });

    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const u = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("u")}@example.com`, passwordHash: "x" } as never });
      const actor: TenantActor = { kind: "tenant", userId: u.id, tenantId: t.id, isOwner: false, organizationId: null, activeModules: ["STATION"], permissions: new Set() };
      const ids = async () => (await announcementsFor(actor)).map((a) => a.id);
      expect(await ids()).toEqual([pinned.id, live.id]); // critical first; scheduled, ended and other tenants' hidden
      expect(await dismissAnnouncement(actor, live.id)).toBe(true);
      expect(await dismissAnnouncement(actor, pinned.id)).toBe(false);
      expect(await ids()).toEqual([pinned.id]);
      // CON-008: changelog entries live in the What's new feed, not the banners, and ignore dismissals.
      const feed = await announcementsFor(actor, new Date(), "CHANGELOG");
      expect(feed.map((e) => e.id)).toEqual([note.id]);
      await dismissAnnouncement(actor, note.id);
      expect((await announcementsFor(actor, new Date(), "CHANGELOG")).map((e) => e.id)).toEqual([note.id]);
    });
  });
});
