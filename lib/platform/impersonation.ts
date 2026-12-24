import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { enqueue } from "@/lib/outbox";
import { drainSoon } from "@/lib/outbox/run";
import { NOTIFICATION_EVENT } from "@/lib/notifications/dispatch";
import { revokeSupportSessions } from "@/lib/auth/impersonation-session";
import { maskEmail } from "@/lib/shared/mask";

/**
 * CON-012: the impersonation ("view as tenant") log. The console has no
 * impersonation session yet, so this records start, stop and reason and is the
 * gate the future "view as" sign-in must pass through (`10` §5: reason
 * required, time-boxed to 30 minutes, read-only by default).
 */
export const MAX_MINUTES = 30;

export const StartImpersonation = z.object({
  tenantId: z.string().min(1).max(100),
  targetUserId: z.string().min(1).max(100).optional(),
  reason: z.string().trim().min(10, "Say why you need to view this workspace (at least 10 characters).").max(500),
  minutes: z.number().int().min(5).max(MAX_MINUTES).default(MAX_MINUTES),
  readOnly: z.boolean().default(true),
});

export type ImpersonationState = "active" | "ended" | "expired";

export function stateOf(row: { endedAt: Date | null; expiresAt: Date }, now = new Date()): ImpersonationState {
  if (row.endedAt) return "ended";
  return row.expiresAt.getTime() <= now.getTime() ? "expired" : "active";
}

/** Closes this staff member's sessions that ran out of time without being stopped. */
async function closeExpired(platformUserId: string, now: Date) {
  const open = await prisma.impersonationLog.findMany({ where: { platformUserId, endedAt: null, expiresAt: { lte: now } }, select: { id: true, expiresAt: true } });
  for (const o of open) {
    await prisma.impersonationLog.updateMany({ where: { id: o.id, endedAt: null }, data: { endedAt: o.expiresAt, endReason: "expired" } });
    await revokeSupportSessions(o.id, now); // ID-008
  }
}

/**
 * Q32 (owner decision 2026-12-24): support may change things in a workspace
 * only under strict controls. View only stays the default; an edit session
 * needs a super admin, a fresh authenticator code (checked by the route), a
 * named active user to act as, and shows a red banner in the workspace. Every
 * change in it is logged with the session id (lib/auth/guards.ts).
 */
export function assertEditSessionAllowed(actor: { isSuperAdmin: boolean }, input: { readOnly: boolean; targetUserId?: string }) {
  if (input.readOnly) return;
  if (!actor.isSuperAdmin) throw new DomainError(403, "support_edit_owner_only", "Only a console owner (super admin) can start a support session that can make changes.");
  if (!input.targetUserId) throw new DomainError(400, "support_edit_needs_user", "Choose the workspace user to act as: changes are made in their name.");
}

export async function startImpersonation(
  actor: { userId: string; isSuperAdmin: boolean },
  input: z.infer<typeof StartImpersonation>,
  meta: { ip: string | null; userAgent: string | null },
  now = new Date(),
) {
  const actorId = actor.userId;
  assertEditSessionAllowed(actor, input);
  const tenant = await prisma.tenant.findUnique({ where: { id: input.tenantId }, select: { id: true } });
  if (!tenant) throw new DomainError(404, "tenant_not_found", "Workspace not found.");
  if (input.targetUserId) {
    const user = await prisma.tenantUser.findFirst({ where: { id: input.targetUserId, tenantId: input.tenantId }, select: { id: true, status: true } });
    if (!user) throw new DomainError(404, "not_found", "That user isn't in this workspace.");
    if (!input.readOnly && user.status !== "ACTIVE") throw new DomainError(409, "impersonation_no_user", "That user is not active in this workspace.");
  }
  await closeExpired(actorId, now);
  // One at a time per staff member, so every action maps to one reason.
  const active = await prisma.impersonationLog.findFirst({ where: { platformUserId: actorId, endedAt: null, expiresAt: { gt: now } }, select: { id: true } });
  if (active) throw new DomainError(409, "impersonation_active", "You are already viewing a workspace. Stop that session first.");
  return prisma.impersonationLog.create({
    data: {
      platformUserId: actorId,
      tenantId: input.tenantId,
      targetUserId: input.targetUserId ?? null,
      reason: input.reason,
      readOnly: input.readOnly,
      startedAt: now,
      expiresAt: new Date(now.getTime() + input.minutes * 60_000),
      ip: meta.ip,
      userAgent: meta.userAgent,
    },
  });
}

/** Only the staff member who started it (or a super admin) can stop it. */
export async function endImpersonation(id: string, actor: { userId: string; isSuperAdmin: boolean }, now = new Date()) {
  const row = await prisma.impersonationLog.findUnique({ where: { id } });
  if (!row || (row.platformUserId !== actor.userId && !actor.isSuperAdmin)) throw new DomainError(404, "not_found", "Session not found.");
  if (row.endedAt) throw new DomainError(409, "impersonation_ended", "This session has already ended.");
  const expired = stateOf(row, now) === "expired";
  const r = await prisma.impersonationLog.updateMany({ where: { id, endedAt: null }, data: { endedAt: expired ? row.expiresAt : now, endReason: expired ? "expired" : "ended" } });
  if (r.count === 0) throw new DomainError(409, "impersonation_ended", "This session has already ended.");
  // ID-008: the workspace tab opened from it is signed out at once.
  await revokeSupportSessions(id, now);
  return prisma.impersonationLog.findUniqueOrThrow({ where: { id } });
}

/**
 * CON-012: the workspace is told when OpsTrack support opens it (`22` §2.1:
 * "impersonate with reason, audited, time-boxed, tenant notified"). Active
 * owners get an in-app inbox item and an e-mail with who, why and until when.
 * ID-008: the e-mail is queued on the outbox (retried there, never blocks the
 * support session; the in-app item and the audit log record it at once).
 */
export async function notifyImpersonationStart(row: { id: string; tenantId: string; platformUserId: string; reason: string; readOnly: boolean; expiresAt: Date; targetUserId: string | null }) {
  const [tenant, staff, owners, target] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: row.tenantId }, select: { name: true, activeModules: true } }),
    prisma.platformUser.findUnique({ where: { id: row.platformUserId }, select: { firstName: true, email: true } }),
    prisma.tenantUser.findMany({ where: { tenantId: row.tenantId, isOwner: true, status: "ACTIVE" }, select: { id: true, email: true, firstName: true } }),
    row.targetUserId ? prisma.tenantUser.findFirst({ where: { id: row.targetUserId, tenantId: row.tenantId }, select: { firstName: true, email: true } }) : Promise.resolve(null),
  ]);
  if (!tenant || owners.length === 0) return { notified: 0 };
  const until = row.expiresAt.toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
  const who = staff?.firstName ? `${staff.firstName} from OpsTrack support` : "OpsTrack support";
  const as = target ? ` as ${target.firstName || "one of your users"}` : "";
  const title = row.readOnly ? "OpsTrack support is viewing your workspace" : "OpsTrack support can make changes in your workspace";
  const body = [
    `${who} opened ${tenant.name}${as} to help you${row.readOnly ? " (view only: nothing can be changed)" : " and can make changes in that person's name. Every change is recorded in your activity log under OpsTrack support"}.`,
    `Reason: ${row.reason}`,
    `Access ends by ${until} (Lagos time). If you did not ask for help, reply to this message or contact OpsTrack support.`,
  ].join("\n");
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const message = await tx.notificationMessage.create({
      data: {
        tenantId: row.tenantId,
        module: tenant.activeModules.includes("FLEET") ? "FLEET" : "STATION",
        title,
        body,
        channels: ["IN_APP", "EMAIL"],
        audienceType: "USERS",
        audienceIds: owners.map((o) => o.id),
        audienceActorType: "TENANT_USER",
        createdById: null, // system notice
        status: "SENT",
        sentAt: now,
      },
    });
    await tx.notificationDelivery.createMany({
      data: [
        ...owners.map((o) => ({ tenantId: row.tenantId, messageId: message.id, userId: o.id, actorType: "TENANT_USER" as const, channel: "IN_APP" as const, status: "SENT" as const, sentAt: now })),
        // ID-008: the e-mail goes through the outbox (retried, and settled on the message) instead of inline.
        ...owners.map((o) => ({ tenantId: row.tenantId, messageId: message.id, userId: o.id, actorType: "TENANT_USER" as const, channel: "EMAIL" as const, status: "PENDING" as const })),
      ],
    });
    await enqueue(tx, { type: NOTIFICATION_EVENT, tenantId: row.tenantId, aggregateType: "NotificationMessage", aggregateId: message.id, payload: { messageId: message.id }, dedupeKey: `notification:${message.id}` });
  });
  drainSoon();
  return { notified: owners.length, emailQueued: owners.length };
}

export const ImpersonationQuery = z.object({
  tenantId: z.string().max(100).optional(),
  platformUserId: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export async function listImpersonations(q: z.infer<typeof ImpersonationQuery>, now = new Date()) {
  const rows = await prisma.impersonationLog.findMany({
    where: { ...(q.tenantId ? { tenantId: q.tenantId } : {}), ...(q.platformUserId ? { platformUserId: q.platformUserId } : {}) },
    orderBy: { startedAt: "desc" },
    take: q.limit,
  });
  const [staff, tenants] = await Promise.all([
    prisma.platformUser.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.platformUserId))] } }, select: { id: true, email: true } }),
    prisma.tenant.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.tenantId))] } }, select: { id: true, name: true } }),
  ]);
  const email = new Map(staff.map((s) => [s.id, s.email]));
  const name = new Map(tenants.map((t) => [t.id, t.name]));
  return rows.map((r) => ({ ...r, staff: email.get(r.platformUserId) ?? r.platformUserId, tenantName: name.get(r.tenantId) ?? null, state: stateOf(r, now) }));
}

/**
 * Q32: the active users of a workspace a support edit session can act as
 * (owners first). E-mails are masked, as elsewhere in the console.
 */
export async function supportSessionUsers(tenantId: string) {
  const rows = await prisma.tenantUser.findMany({
    where: { tenantId, status: "ACTIVE" },
    orderBy: [{ isOwner: "desc" }, { firstName: "asc" }],
    take: 200,
    select: { id: true, firstName: true, lastName: true, email: true, isOwner: true },
  });
  return rows.map((u) => ({ id: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(" ") || maskEmail(u.email), email: maskEmail(u.email), isOwner: u.isOwner }));
}
