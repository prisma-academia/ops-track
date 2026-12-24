import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { DsrStatus, SupportTicketStatus } from "@/lib/generated/prisma/enums";

/**
 * ID-006 follow-up for console staff: the open work a staff member holds when
 * they are deactivated, handed to the colleague chosen (or left unassigned so
 * the support desk and data-request lists show it as needing someone).
 *
 *  - support tickets assigned to them that are not resolved or closed (each
 *    gets an internal note saying who handed it over),
 *  - data subject requests (DSRs) assigned to them that are still open (each
 *    gets an `assigned` entry in its append-only history).
 *
 * Authored records are kept. Platform context.
 */
const OPEN_TICKET: SupportTicketStatus[] = ["OPEN", "PENDING", "ON_HOLD"];
const OPEN_DSR: DsrStatus[] = ["RECEIVED", "IN_PROGRESS"];

export type ConsoleOpenWork = { tickets: number; dsrs: number };

export async function consoleOpenWorkFor(userId: string): Promise<ConsoleOpenWork> {
  const [tickets, dsrs] = await Promise.all([
    prisma.supportTicket.count({ where: { assignedToId: userId, status: { in: OPEN_TICKET } } }),
    prisma.dataSubjectRequest.count({ where: { assignedToId: userId, status: { in: OPEN_DSR } } }),
  ]);
  return { tickets, dsrs };
}

const staffName = (u: { firstName: string | null; lastName: string | null; email: string }) => [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email;

/** Active console staff who can take the work over (not the person leaving). */
export async function consoleHandOverCandidates(fromUserId: string) {
  const rows = await prisma.platformUser.findMany({
    where: { status: "ACTIVE", id: { not: fromUserId } },
    select: { id: true, firstName: true, lastName: true, email: true, isSuperAdmin: true },
    orderBy: [{ isSuperAdmin: "desc" }, { firstName: "asc" }],
    take: 200,
  });
  return rows.map((u) => ({ id: u.id, name: staffName(u), isOwner: u.isSuperAdmin }));
}

/** Throws unless `toUserId` is another active console staff member. */
export async function assertConsoleHandOverTarget(fromUserId: string, toUserId: string) {
  if (toUserId === fromUserId) throw new DomainError(400, "validation_error", "Choose someone other than the person leaving.");
  const to = await prisma.platformUser.findFirst({ where: { id: toUserId, status: "ACTIVE" }, select: { id: true } });
  if (!to) throw new DomainError(404, "not_found", "The person to hand the work to was not found among active console staff.");
}

/**
 * Move the open work. Call after the status change, with the target checked
 * (assertConsoleHandOverTarget). Returns what moved, for the audit row.
 */
export async function handOverConsoleWork(input: { fromUserId: string; toUserId: string | null; actorId: string; now?: Date }) {
  const now = input.now ?? new Date();
  const [from, to] = await Promise.all([
    prisma.platformUser.findFirst({ where: { id: input.fromUserId }, select: { firstName: true, lastName: true, email: true } }),
    input.toUserId ? prisma.platformUser.findFirst({ where: { id: input.toUserId }, select: { firstName: true, lastName: true, email: true } }) : null,
  ]);
  const fromName = from ? staffName(from) : "a former staff member";
  const toName = to ? staffName(to) : null;

  return prisma.$transaction(async (tx) => {
    const tickets = await tx.supportTicket.findMany({ where: { assignedToId: input.fromUserId, status: { in: OPEN_TICKET } }, select: { id: true, tenantId: true, channel: true } });
    if (tickets.length) {
      await tx.supportTicket.updateMany({ where: { id: { in: tickets.map((t) => t.id) }, assignedToId: input.fromUserId }, data: { assignedToId: input.toUserId } });
      await tx.supportTicketMessage.createMany({
        data: tickets.map((t) => ({
          ticketId: t.id,
          tenantId: t.tenantId,
          authorType: "SYSTEM",
          authorId: input.actorId,
          authorName: "OpsTrack",
          body: toName ? `Handed over from ${fromName} to ${toName} (account deactivated).` : `Unassigned: ${fromName}'s account was deactivated.`,
          internal: true,
          channel: t.channel,
          createdAt: now,
        })),
      });
    }
    const dsrs = await tx.dataSubjectRequest.findMany({ where: { assignedToId: input.fromUserId, status: { in: OPEN_DSR } }, select: { id: true } });
    if (dsrs.length) {
      await tx.dataSubjectRequest.updateMany({ where: { id: { in: dsrs.map((d) => d.id) }, assignedToId: input.fromUserId }, data: { assignedToId: input.toUserId } });
      await tx.dataSubjectRequestAction.createMany({
        data: dsrs.map((d) => ({ requestId: d.id, kind: "assigned", note: `${input.toUserId ?? "unassigned"} (hand-over: ${fromName}'s account was deactivated)`, actorId: input.actorId, createdAt: now })),
      });
    }
    return { tickets: tickets.length, dsrs: dsrs.length, toUserId: input.toUserId };
  });
}
