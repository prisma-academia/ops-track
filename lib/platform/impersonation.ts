import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";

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
  for (const o of open) await prisma.impersonationLog.updateMany({ where: { id: o.id, endedAt: null }, data: { endedAt: o.expiresAt, endReason: "expired" } });
}

export async function startImpersonation(
  actorId: string,
  input: z.infer<typeof StartImpersonation>,
  meta: { ip: string | null; userAgent: string | null },
  now = new Date(),
) {
  const tenant = await prisma.tenant.findUnique({ where: { id: input.tenantId }, select: { id: true } });
  if (!tenant) throw new DomainError(404, "tenant_not_found", "Workspace not found.");
  if (input.targetUserId) {
    const user = await prisma.tenantUser.findFirst({ where: { id: input.targetUserId, tenantId: input.tenantId }, select: { id: true } });
    if (!user) throw new DomainError(404, "not_found", "That user isn't in this workspace.");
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
  return prisma.impersonationLog.findUniqueOrThrow({ where: { id } });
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
