import { z } from "zod";
import { prisma } from "@/lib/db/client";
import type { TenantActor } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/api/domain-error";

/**
 * CON-005: banners the platform shows inside workspaces. An announcement is
 * live between startsAt and endsAt (open-ended when empty) unless archived,
 * and goes to the tenants and users its audience matches. Empty audience =
 * everyone. Dismissible ones stay hidden for the user who closed them.
 */
export const AudienceSchema = z.object({
  planCodes: z.array(z.string().min(1)).max(50).optional(),
  subscriptionStatuses: z.array(z.string().min(1)).max(10).optional(),
  modules: z.array(z.enum(["STATION", "FLEET"])).max(2).optional(),
  tenantIds: z.array(z.string().min(1)).max(500).optional(),
  ownersOnly: z.boolean().optional(),
});
export type Audience = z.infer<typeof AudienceSchema>;

export const AnnouncementInput = z.object({
  title: z.string().trim().min(3).max(120),
  body: z.string().trim().min(3).max(1000),
  tone: z.enum(["INFO", "WARNING", "CRITICAL"]).default("INFO"),
  placement: z.enum(["BANNER", "CHANGELOG"]).default("BANNER"),
  audience: AudienceSchema.default({}),
  linkUrl: z.string().trim().max(500).refine((v) => v.startsWith("/") || v.startsWith("https://"), "Use a path (/admin/…) or an https link.").optional().nullable(),
  linkLabel: z.string().trim().max(40).optional().nullable(),
  dismissible: z.boolean().default(true),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date().optional().nullable(),
});

export type AudienceContext = { tenantId: string; isOwner: boolean; modules: string[]; planCode: string | null; subscriptionStatus: string | null };

export function parseAudience(raw: unknown): Audience {
  const r = AudienceSchema.safeParse(raw ?? {});
  // A malformed audience must not broadcast to everyone: show it to no one.
  return r.success ? r.data : { tenantIds: [] };
}

export function audienceMatches(a: Audience, ctx: AudienceContext): boolean {
  if (a.tenantIds && !a.tenantIds.includes(ctx.tenantId)) return false;
  if (a.ownersOnly && !ctx.isOwner) return false;
  if (a.modules?.length && !a.modules.some((m) => ctx.modules.includes(m))) return false;
  if (a.planCodes?.length && (!ctx.planCode || !a.planCodes.includes(ctx.planCode))) return false;
  if (a.subscriptionStatuses?.length && (!ctx.subscriptionStatus || !a.subscriptionStatuses.includes(ctx.subscriptionStatus))) return false;
  return true;
}

export const liveWhere = (now: Date) => ({ archivedAt: null, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] });

/**
 * Banners (default) or the "What's new" feed (CON-008) for a user. Changelog
 * entries ignore dismissals: the feed tracks "seen" on the device instead.
 */
export async function announcementsFor(actor: TenantActor, now = new Date(), placement: "BANNER" | "CHANGELOG" = "BANNER") {
  const live = await prisma.announcement.findMany({
    where: { ...liveWhere(now), placement },
    orderBy: placement === "BANNER" ? [{ tone: "desc" }, { startsAt: "desc" }] : [{ startsAt: "desc" }],
    take: placement === "BANNER" ? 20 : 30,
  });
  if (!live.length) return [];
  const [tenant, sub, dismissed] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { activeModules: true } }),
    prisma.billingSubscription.findUnique({ where: { tenantId: actor.tenantId }, select: { status: true, planVersion: { select: { plan: { select: { code: true } } } } } }),
    prisma.announcementDismissal.findMany({ where: { tenantId: actor.tenantId, userId: actor.userId, announcementId: { in: live.map((a) => a.id) } }, select: { announcementId: true } }),
  ]);
  const ctx: AudienceContext = {
    tenantId: actor.tenantId,
    isOwner: actor.isOwner,
    modules: tenant?.activeModules ?? [],
    planCode: sub?.planVersion.plan.code ?? null,
    subscriptionStatus: sub?.status ?? null,
  };
  const hidden = new Set(dismissed.map((d) => d.announcementId));
  return live
    .filter((a) => audienceMatches(parseAudience(a.audience), ctx) && (placement === "CHANGELOG" || !(a.dismissible && hidden.has(a.id))))
    .map((a) => ({ id: a.id, title: a.title, body: a.body, tone: a.tone, linkUrl: a.linkUrl, linkLabel: a.linkLabel, dismissible: a.dismissible, startsAt: a.startsAt.toISOString() }));
}

export async function dismissAnnouncement(actor: TenantActor, id: string) {
  const a = await prisma.announcement.findUnique({ where: { id }, select: { dismissible: true } });
  if (!a?.dismissible) return false;
  await prisma.announcementDismissal.upsert({
    where: { announcementId_userId: { announcementId: id, userId: actor.userId } },
    update: {},
    create: { tenantId: actor.tenantId, announcementId: id, userId: actor.userId },
  });
  return true;
}

// ---------------------------------------------------------------- console (CON-005)

type AnnouncementFields = z.infer<typeof AnnouncementInput>;

/** Console list of announcements (live, scheduled, ended, archived), newest first. */
export async function listConsoleAnnouncements() {
  const rows = await prisma.announcement.findMany({
    orderBy: { startsAt: "desc" },
    take: 200,
    include: { createdBy: { select: { email: true } }, _count: { select: { dismissals: true } } },
  });
  return rows.map(({ createdBy, _count, ...a }) => ({ ...a, createdBy: createdBy.email, dismissals: _count.dismissals }));
}

export async function createAnnouncement(body: AnnouncementFields, createdById: string) {
  if (body.endsAt && body.endsAt <= body.startsAt) throw new DomainError(400, "validation_error", "The end must be after the start.");
  return prisma.announcement.create({ data: { ...body, linkUrl: body.linkUrl || null, linkLabel: body.linkLabel || null, endsAt: body.endsAt ?? null, createdById } });
}

export async function findAnnouncement(id: string) {
  const existing = await prisma.announcement.findUnique({ where: { id } });
  if (!existing) throw new DomainError(404, "not_found", "Announcement not found.");
  return existing;
}

/** Edit an announcement, end it now, or archive it. */
export async function changeAnnouncement(id: string, body: { action: "archive" | "end-now" } | AnnouncementFields, now = new Date()) {
  const data =
    "action" in body
      ? body.action === "archive"
        ? { archivedAt: now }
        : { endsAt: now }
      : { ...body, linkUrl: body.linkUrl || null, linkLabel: body.linkLabel || null, endsAt: body.endsAt ?? null };
  if (!("action" in body) && body.endsAt && body.endsAt <= body.startsAt) throw new DomainError(400, "validation_error", "The end must be after the start.");
  return prisma.announcement.update({ where: { id }, data });
}
