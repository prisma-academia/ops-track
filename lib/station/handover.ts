import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { TenantActor } from "@/lib/auth/permissions";
import { ACTIVE_EXCEPTION_STATUSES, EXCEPTION_RULES, dueAtFor } from "@/lib/exceptions/rules";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { enqueue } from "@/lib/outbox";
import { cashPosition } from "./cash";
import { HANDOVER_DECIDED_EVENT, HANDOVER_REQUESTED_EVENT } from "./handover-events";

/**
 * STN-009 (US-3.9): shift handover between supervisors.
 *
 *   outgoing hands over → PENDING: cash counted against the cash the station's
 *     records say is in the tills (STN-008 position), plus the open issues
 *     (typed by the supervisor, and the station's open exceptions at the time)
 *   incoming accepts (optionally with their own count) → ACCEPTED
 *              or disputes (with a reason)              → DISPUTED
 *   outgoing (or the owner) cancels a pending handover   → CANCELLED
 *
 * A difference beyond the policy's cash tolerance is flagged; a flagged
 * acceptance or any dispute raises a CASH_DISCREPANCY exception at the
 * station. One pending handover per station at a time.
 */

export type HandoverIssue = { text: string; ticketId?: string | null };
export type HandoverInput = { toUserId: string; cashCounted: number; issues?: string[]; note?: string | null };
export type HandoverDecision = { action: "accept" | "dispute" | "cancel"; receiverCount?: number | null; note?: string | null };

const n = (v: unknown) => Number(v ?? 0);
const r2 = (v: number) => Math.round(v * 100) / 100;
const naira = (v: number) => `₦${v.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

/** Is a counted-vs-expected difference beyond the tolerance? (pure) */
export function handoverFlag(expected: number, counted: number, tolerance: number) {
  const difference = r2(counted - expected);
  return { difference, flagged: Math.abs(difference) > tolerance + 0.005 };
}

const displayName = (u: { firstName: string | null; lastName: string | null; email: string }) => [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email;

async function stationOf(tenantId: string, stationId: string) {
  const station = await prisma.station.findFirst({ where: { id: stationId, tenantId }, select: { id: true, name: true } });
  if (!station) throw new DomainError(404, "not_found", "Station not found.");
  return station;
}

async function openTickets(tenantId: string, stationId: string) {
  return prisma.ticket.findMany({
    where: { tenantId, stationId, status: { in: ACTIVE_EXCEPTION_STATUSES } },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, title: true, category: true, severity: true },
  });
}

/** What the handover form needs: expected cash, who can take over, open exceptions, and the history. */
export async function handoverBoard(actor: TenantActor, stationId: string) {
  await stationOf(actor.tenantId, stationId);
  const [position, policy, tickets, candidates, rows] = await Promise.all([
    cashPosition(actor.tenantId, stationId),
    getTenantPolicy(actor.tenantId),
    openTickets(actor.tenantId, stationId),
    prisma.tenantUser.findMany({
      where: { tenantId: actor.tenantId, status: "ACTIVE", id: { not: actor.userId }, OR: [{ isOwner: true }, { stations: { some: { id: stationId } } }] },
      orderBy: [{ firstName: "asc" }, { email: "asc" }],
      take: 100,
      select: { id: true, firstName: true, lastName: true, email: true },
    }),
    prisma.shiftHandover.findMany({ where: { tenantId: actor.tenantId, stationId }, orderBy: { handedAt: "desc" }, take: 30 }),
  ]);
  const ids = [...new Set(rows.flatMap((r) => [r.fromUserId, r.toUserId]))];
  const users = ids.length ? await prisma.tenantUser.findMany({ where: { tenantId: actor.tenantId, id: { in: ids } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [];
  const name = new Map(users.map((u) => [u.id, displayName(u)]));
  return {
    expectedCash: r2(position.inTills),
    tolerance: policy.tolerances.cashShort,
    openTickets: tickets,
    candidates: candidates.map((u) => ({ id: u.id, name: displayName(u) })),
    handovers: rows.map((h) => ({
      id: h.id,
      status: h.status,
      from: name.get(h.fromUserId) ?? "Former user",
      to: name.get(h.toUserId) ?? "Former user",
      mineToDecide: h.status === "PENDING" && h.toUserId === actor.userId,
      mineToCancel: h.status === "PENDING" && (h.fromUserId === actor.userId || actor.isOwner),
      cashExpected: n(h.cashExpected),
      cashCounted: n(h.cashCounted),
      difference: n(h.difference),
      tolerance: n(h.tolerance),
      flagged: h.flagged,
      receiverCount: h.receiverCount == null ? null : n(h.receiverCount),
      openIssues: (Array.isArray(h.openIssues) ? h.openIssues : []) as HandoverIssue[],
      note: h.note,
      decisionNote: h.decisionNote,
      handedAt: h.handedAt,
      decidedAt: h.decidedAt,
      ticketId: h.ticketId,
    })),
  };
}

export async function createHandover(actor: TenantActor, stationId: string, input: HandoverInput) {
  await stationOf(actor.tenantId, stationId);
  if (input.toUserId === actor.userId) throw new DomainError(400, "validation_error", "Hand over to someone else.");
  if (!(input.cashCounted >= 0)) throw new DomainError(400, "validation_error", "Enter the cash counted (0 if the tills are empty).");
  const to = await prisma.tenantUser.findFirst({ where: { id: input.toUserId, tenantId: actor.tenantId, status: "ACTIVE" }, select: { id: true } });
  if (!to) throw new DomainError(400, "validation_error", "Choose an active user to hand over to.");
  const pending = await prisma.shiftHandover.findFirst({ where: { tenantId: actor.tenantId, stationId, status: "PENDING" }, select: { id: true } });
  if (pending) throw new DomainError(409, "handover_pending", "A handover at this station is still waiting to be accepted. Cancel it or have it accepted first.");

  const [position, policy, tickets] = await Promise.all([cashPosition(actor.tenantId, stationId), getTenantPolicy(actor.tenantId), openTickets(actor.tenantId, stationId)]);
  const expected = r2(position.inTills);
  const tolerance = policy.tolerances.cashShort;
  const { difference, flagged } = handoverFlag(expected, input.cashCounted, tolerance);
  const issues: HandoverIssue[] = [
    ...(input.issues ?? []).map((t) => t.trim()).filter(Boolean).slice(0, 20).map((text) => ({ text: text.slice(0, 300) })),
    ...tickets.map((t) => ({ text: t.title, ticketId: t.id })),
  ];
  return prisma.$transaction(async (tx) => {
    const created = await tx.shiftHandover.create({
      data: {
        tenantId: actor.tenantId,
        stationId,
        fromUserId: actor.userId,
        toUserId: input.toUserId,
        cashExpected: expected,
        cashCounted: input.cashCounted,
        difference,
        tolerance,
        flagged,
        openIssues: issues as unknown as Prisma.InputJsonValue,
        note: input.note?.trim() || null,
      },
    });
    // STN-009: tell the incoming supervisor a handover waits for them.
    await enqueue(tx, { type: HANDOVER_REQUESTED_EVENT, tenantId: actor.tenantId, aggregateType: "ShiftHandover", aggregateId: created.id, payload: { stationId }, dedupeKey: `shift-handover:${created.id}:requested` });
    return created;
  });
}

export async function decideHandover(actor: TenantActor, id: string, input: HandoverDecision) {
  const h = await prisma.shiftHandover.findFirst({ where: { id, tenantId: actor.tenantId }, include: { station: { select: { name: true } } } });
  if (!h) throw new DomainError(404, "not_found", "Handover not found.");
  if (h.status !== "PENDING") throw new DomainError(409, "invalid_transition", "This handover has already been settled.");
  const note = input.note?.trim() || null;

  if (input.action === "cancel") {
    if (h.fromUserId !== actor.userId && !actor.isOwner) throw new DomainError(403, "forbidden", "Only the person handing over (or the owner) can cancel it.");
    return prisma.shiftHandover.update({ where: { id }, data: { status: "CANCELLED", decidedAt: new Date(), decisionNote: note } });
  }

  if (h.toUserId !== actor.userId) throw new DomainError(403, "forbidden", "Only the person taking over can accept or dispute this handover.");
  if (input.action === "dispute" && !note) throw new DomainError(400, "reason_required", "Say what doesn't match.");
  const tolerance = n(h.tolerance);
  const receiverCount = input.receiverCount == null ? null : r2(input.receiverCount);
  // A recount that differs from the outgoing count beyond tolerance is a discrepancy too.
  const recountOff = receiverCount != null && Math.abs(receiverCount - n(h.cashCounted)) > tolerance + 0.005;
  const flagged = h.flagged || recountOff;
  const raise = input.action === "dispute" || flagged;
  const status = input.action === "accept" ? "ACCEPTED" : "DISPUTED";

  return prisma.$transaction(async (tx) => {
    const claimed = await tx.shiftHandover.updateMany({ where: { id, status: "PENDING" }, data: { status, receiverCount, flagged, decidedAt: new Date(), decisionNote: note } });
    if (claimed.count !== 1) throw new DomainError(409, "invalid_transition", "This handover has already been settled.");
    let ticketId: string | null = null;
    if (raise) {
      const severity = EXCEPTION_RULES.CASH_DISCREPANCY.severity;
      const parts = [
        `Expected in the tills ${naira(n(h.cashExpected))}, counted ${naira(n(h.cashCounted))} (difference ${naira(n(h.difference))}, tolerance ${naira(tolerance)}).`,
        receiverCount != null ? `Recounted by the incoming supervisor: ${naira(receiverCount)}.` : null,
        note ? `Note: ${note}` : null,
      ].filter(Boolean);
      const ticket = await tx.ticket.create({
        data: {
          tenantId: h.tenantId,
          stationId: h.stationId,
          raisedById: actor.userId,
          category: "CASH_DISCREPANCY",
          severity,
          dueAt: dueAtFor(severity, new Date()),
          origin: "SYSTEM",
          title: input.action === "dispute" ? `Shift handover disputed at ${h.station.name}` : `Cash difference at shift handover (${naira(n(h.difference))})`,
          description: parts.join(" "),
          status: "OPEN",
          sourceKey: `shift-handover:${h.id}`,
        },
        select: { id: true },
      });
      ticketId = ticket.id;
      await tx.shiftHandover.update({ where: { id }, data: { ticketId } });
    }
    // STN-009: tell the outgoing supervisor how it was settled.
    await enqueue(tx, { type: HANDOVER_DECIDED_EVENT, tenantId: h.tenantId, aggregateType: "ShiftHandover", aggregateId: id, payload: { stationId: h.stationId, status }, dedupeKey: `shift-handover:${id}:decided` });
    return { id, status, flagged, ticketId };
  });
}
