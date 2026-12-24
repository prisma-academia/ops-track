import type { ExceptionSeverity, TicketStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { defineMachine, recordTransition } from "@/lib/state/machine";
import { notifyInApp } from "@/lib/notifications/in-app";
import { ACTIVE_EXCEPTION_STATUSES, EXCEPTION_RULES, SLA_HOURS, dueAtFor } from "./rules";
import { checkResolutionFits, postResolution } from "./postings";
import { applyPumpStep } from "./pump-repair";
import { raiseRecalibrationTasks } from "./recalibration";
import { tenantScope } from "@/lib/db/repositories";
import { resolveStaffCharge } from "./staff-receivables";

/**
 * EXC-001 (L13): the exception lifecycle on tickets. Worker-safe (no next/*).
 * Legacy statuses stay valid: an APPROVED ticket counts as acknowledged.
 */
export type ExceptionAction = "triage" | "investigate" | "resolve" | "verify" | "reject_resolution" | "escalate";

export const exceptionMachine = defineMachine<TicketStatus, ExceptionAction>("exception", {
  triage: { from: ["OPEN", "APPROVED"], to: "TRIAGED", label: "Triage the exception" },
  investigate: { from: ["OPEN", "APPROVED", "TRIAGED", "ESCALATED"], to: "INVESTIGATING", label: "Start investigating" },
  resolve: { from: ["OPEN", "APPROVED", "TRIAGED", "INVESTIGATING", "ESCALATED"], to: "RESOLVED", label: "Resolve the exception" },
  verify: { from: ["RESOLVED"], to: "CLOSED", label: "Verify and close" },
  reject_resolution: { from: ["RESOLVED"], to: "INVESTIGATING", label: "Send back for investigation" },
  escalate: { from: ["OPEN", "APPROVED", "TRIAGED", "INVESTIGATING"], to: "ESCALATED", label: "Escalate" },
});

export type ExceptionInput = {
  tenantId: string;
  ticketId: string;
  action: Exclude<ExceptionAction, "escalate">;
  actorId: string;
  ownerId?: string | null;
  severity?: ExceptionSeverity;
  resolutionType?: string;
  remark?: string;
  /** EXC-001 (US-4.4): STAFF_RECEIVABLE only: who owes the shortage and how much (defaults from the source). */
  chargedToId?: string | null;
  chargedAmount?: number | null;
  now?: Date;
};

export async function actOnException(input: ExceptionInput) {
  const now = input.now ?? new Date();
  const remark = input.remark?.trim() || null;
  const t = await prisma.ticket.findUnique({
    where: { id: input.ticketId },
    select: { id: true, tenantId: true, stationId: true, status: true, category: true, severity: true, resolvedById: true, resolutionType: true, stationDayId: true, sourceKey: true, pumpId: true },
  });
  if (!t || t.tenantId !== input.tenantId) throw new DomainError(404, "not_found", "Exception not found.");
  const to = exceptionMachine.next(t.status, input.action);

  let data: Record<string, unknown> = { status: to };
  if (input.action === "triage") {
    const severity = input.severity ?? t.severity;
    if (input.ownerId) {
      const owner = await prisma.tenantUser.findFirst({ where: { id: input.ownerId, tenantId: t.tenantId, status: "ACTIVE" }, select: { id: true } });
      if (!owner) throw new DomainError(404, "not_found", "Owner not found in this workspace.");
    }
    data = { ...data, severity, ownerId: input.ownerId ?? null, dueAt: dueAtFor(severity, now) };
  } else if (input.action === "investigate") {
    // Picking up an escalated exception restarts its clock.
    if (t.status === "ESCALATED") data = { ...data, dueAt: dueAtFor(t.severity, now) };
    if (!input.ownerId) data = { ...data, ownerId: input.actorId };
    else data = { ...data, ownerId: input.ownerId };
  } else if (input.action === "resolve") {
    const allowed = EXCEPTION_RULES[t.category].resolutions;
    if (!input.resolutionType || !allowed.includes(input.resolutionType)) {
      throw new DomainError(400, "validation_error", `Choose how this was resolved: ${allowed.join(", ")}.`);
    }
    if (!remark) throw new DomainError(400, "remark_required", "Say what was done.");
    await checkResolutionFits(t, input.resolutionType);
    // US-4.4: charging a shortage to staff names who owes it; any other resolution clears a charge.
    const charge = input.resolutionType === "STAFF_RECEIVABLE"
      ? await resolveStaffCharge(tenantScope(), t, { chargedToId: input.chargedToId, chargedAmount: input.chargedAmount })
      : { chargedToId: null, chargedAmount: null };
    data = { ...data, resolutionType: input.resolutionType, resolvedById: input.actorId, resolvedAt: now, remark, ...charge };
  } else {
    // verify / reject_resolution: someone other than the resolver (SoD).
    if (t.resolvedById && t.resolvedById === input.actorId) {
      throw new DomainError(403, "sod_self_review", "Someone else must verify a resolution you recorded.");
    }
    if (input.action === "verify") data = { ...data, verifiedById: input.actorId, closedAt: now };
    else {
      if (!remark) throw new DomainError(400, "remark_required", "Say why the resolution is not accepted.");
      data = { ...data, resolutionType: null, resolvedById: null, resolvedAt: null, chargedToId: null, chargedAmount: null, dueAt: dueAtFor(t.severity, now) };
    }
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.ticket.update({ where: { id: t.id }, data });
    // L13: closing posts what the resolution means for the books, in the same transaction.
    const journalId = input.action === "verify" && t.resolutionType ? await postResolution(tx, t, t.resolutionType, input.actorId, now) : null;
    // EXC-002: an equipment fault moves its pump: repair under way → MAINTENANCE; verified → ACTIVE.
    const pump = input.action === "triage" ? null : await applyPumpStep(tx, t, input.action === "verify" ? "back_in_service" : "repairing", input.actorId);
    // A meter error leaves the pumps on that tank to recalibrate: one task each.
    const recalibration = input.action === "verify" ? await raiseRecalibrationTasks(tx, t, t.resolutionType, input.actorId, now) : [];
    const reason = [remark, journalId ? `Posted journal ${journalId}` : null, recalibration.length ? `Opened ${recalibration.length} recalibration task${recalibration.length === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ") || null;
    await recordTransition(tx, { tenantId: t.tenantId, aggregateType: "Exception", aggregateId: t.id, action: input.action, fromState: t.status, toState: to, actorId: input.actorId, reason });
    return Object.assign(updated, { journalId, pump, recalibrationTaskIds: recalibration });
  });
}

/** Where an active exception's deadline has passed: stored dueAt, else createdAt + SLA. */
function overdueWhere(now: Date) {
  return {
    status: { in: ACTIVE_EXCEPTION_STATUSES },
    OR: [
      { dueAt: { lt: now } },
      ...(Object.keys(SLA_HOURS) as ExceptionSeverity[]).map((severity) => ({
        dueAt: null,
        severity,
        createdAt: { lt: new Date(now.getTime() - SLA_HOURS[severity] * 3_600_000) },
      })),
    ],
  };
}

/** Job: exceptions past their SLA are escalated; the owner and workspace owners are told in-app. */
export async function escalateOverdue(now = new Date()) {
  const due = await prisma.ticket.findMany({
    where: overdueWhere(now),
    select: { id: true, tenantId: true, status: true, title: true, ownerId: true, escalationLevel: true, station: { select: { name: true } } },
    take: 500,
  });
  let escalated = 0;
  for (const t of due) {
    await prisma.$transaction(async (tx) => {
      await tx.ticket.update({ where: { id: t.id }, data: { status: "ESCALATED", escalatedAt: now, escalationLevel: t.escalationLevel + 1 } });
      await recordTransition(tx, { tenantId: t.tenantId, aggregateType: "Exception", aggregateId: t.id, action: "escalate", fromState: t.status, toState: "ESCALATED", actorId: "system:exception-escalation", reason: "SLA breached" });
    });
    const owners = await prisma.tenantUser.findMany({ where: { tenantId: t.tenantId, isOwner: true, status: "ACTIVE" }, select: { id: true } });
    await notifyInApp({
      tenantId: t.tenantId,
      module: "STATION",
      title: "Exception overdue",
      body: `"${t.title}" at ${t.station.name} is past its deadline and has been escalated.`,
      userIds: [...owners.map((o) => o.id), ...(t.ownerId ? [t.ownerId] : [])],
      now,
    });
    escalated++;
  }
  return { escalated };
}
