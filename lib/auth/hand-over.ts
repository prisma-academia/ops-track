import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { recordTransition } from "@/lib/state/machine";
import type { TicketStatus } from "@/lib/generated/prisma/enums";
import type { TenantActor } from "@/lib/auth/permissions";
import { requireUserWriteAccess } from "@/lib/auth/membership";

/**
 * ID-006 (US-2.7 "reassign open approvals/exceptions"): the open work a staff
 * member holds when they are suspended or banned.
 *
 *  - exceptions they own that are not resolved or closed,
 *  - station days they are reviewing (UNDER_REVIEW),
 *  - approval links (NOT-005) issued to them and not used yet.
 *
 * On offboarding the exceptions and reviews go to the person chosen
 * (`toUserId`), or become unassigned so the inbox shows them as needing an
 * owner. Approval links are expired either way: the expense is still in the
 * Expenses queue for everyone who can approve it. Authored records are kept.
 * Tenant context (the Prisma guard checks `tenantId`).
 */

/** Exceptions still being worked on (RESOLVED waits on a verifier, not the owner). */
const OPEN_EXCEPTION: TicketStatus[] = ["OPEN", "PENDING_APPROVAL", "APPROVED", "TRIAGED", "INVESTIGATING", "ESCALATED"];

export type OpenWork = { exceptions: number; reviews: number; approvalLinks: number };

export async function openWorkFor(tenantId: string, userId: string, now = new Date()): Promise<OpenWork> {
  const [exceptions, reviews, approvalLinks] = await Promise.all([
    prisma.ticket.count({ where: { tenantId, ownerId: userId, status: { in: OPEN_EXCEPTION } } }),
    prisma.stationDay.count({ where: { tenantId, reviewerId: userId, status: "UNDER_REVIEW" } }),
    prisma.actionLink.count({ where: { tenantId, userId, usedAt: null, expiresAt: { gt: now } } }),
  ]);
  return { exceptions, reviews, approvalLinks };
}

/** Active colleagues who can take the work over (not the person leaving). Station-only admins see their organisation. */
export async function handOverCandidates(tenantId: string, fromUserId: string, organizationId: string | null) {
  const rows = await prisma.tenantUser.findMany({
    where: { tenantId, status: "ACTIVE", id: { not: fromUserId }, ...(organizationId ? { OR: [{ organizationId }, { isOwner: true }] } : {}) },
    select: { id: true, firstName: true, lastName: true, email: true, isOwner: true },
    orderBy: [{ isOwner: "desc" }, { firstName: "asc" }],
    take: 200,
  });
  return rows.map((u) => ({ id: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email, isOwner: u.isOwner }));
}

/** Throws unless `toUserId` is an active colleague in the workspace (and not the person leaving). */
export async function assertHandOverTarget(tenantId: string, fromUserId: string, toUserId: string) {
  if (toUserId === fromUserId) throw new DomainError(400, "validation_error", "Choose someone other than the person leaving.");
  const to = await prisma.tenantUser.findFirst({ where: { id: toUserId, tenantId, status: "ACTIVE" }, select: { id: true } });
  if (!to) throw new DomainError(404, "not_found", "The person to hand the work to was not found in this workspace.");
}

/**
 * Move the open work. Call after the status change, with the target already
 * checked (assertHandOverTarget). Each exception gets a `hand_over` entry in
 * its history. Returns what moved.
 */
export async function handOverOpenWork(input: { tenantId: string; fromUserId: string; toUserId: string | null; actorId: string; now?: Date }) {
  const now = input.now ?? new Date();
  const { tenantId, fromUserId, toUserId } = input;
  const tickets = await prisma.ticket.findMany({
    where: { tenantId, ownerId: fromUserId, status: { in: OPEN_EXCEPTION } },
    select: { id: true, status: true },
    take: 1000,
  });
  const reason = toUserId ? "Owner offboarded; handed over" : "Owner offboarded; unassigned";
  if (tickets.length) {
    await prisma.$transaction(async (tx) => {
      await tx.ticket.updateMany({ where: { tenantId, id: { in: tickets.map((t) => t.id) } }, data: { ownerId: toUserId } });
      for (const t of tickets) {
        await recordTransition(tx, { tenantId, aggregateType: "Exception", aggregateId: t.id, action: "hand_over", fromState: t.status, toState: t.status, actorId: input.actorId, reason });
      }
    });
  }
  const reviews = (await prisma.stationDay.updateMany({ where: { tenantId, reviewerId: fromUserId, status: "UNDER_REVIEW" }, data: { reviewerId: toUserId } })).count;
  const approvalLinks = (await prisma.actionLink.updateMany({ where: { tenantId, userId: fromUserId, usedAt: null, expiresAt: { gt: now } }, data: { expiresAt: now } })).count;
  return { exceptions: tickets.length, reviews, approvalLinks, toUserId };
}

/**
 * For the ban dialog: what the person holds, and who can take it over. The
 * caller must be allowed to manage this user (requireUserWriteAccess).
 */
export async function openWorkReport(actor: TenantActor, userId: string) {
  const target = await prisma.tenantUser.findFirst({ where: { id: userId, tenantId: actor.tenantId }, select: { id: true, organizationId: true, activeModules: true } });
  if (!target) throw new DomainError(404, "not_found", "User not found.");
  requireUserWriteAccess(actor, target);
  const stationOnly = target.activeModules.includes("STATION") && !target.activeModules.includes("FLEET");
  const [work, candidates] = await Promise.all([
    openWorkFor(actor.tenantId, target.id),
    handOverCandidates(actor.tenantId, target.id, stationOnly ? target.organizationId : null),
  ]);
  return { ...work, candidates };
}
