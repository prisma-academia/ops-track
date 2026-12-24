import type { AssetStatus, TicketStatus } from "@/lib/generated/prisma/client";
import type { Tx as LedgerTx } from "@/lib/ledger/post";

/**
 * EXC-002 (US-7.4): an equipment fault tracks its pump from fault to repair to
 * service. Raising the fault puts the pump on ISSUE (ticket-service). Then:
 *
 *   investigate / resolve / send back → MAINTENANCE (repair under way)
 *   verify (closed by someone else)   → ACTIVE, once no other fault on the pump is still open
 *   legacy reject (false report)      → ACTIVE, on the same condition
 *
 * Only a pump the fault flow itself parked (ISSUE or MAINTENANCE) is moved: a
 * pump someone switched OFFLINE by hand stays offline.
 */
type Tx = Pick<LedgerTx, "pump" | "ticket" | "stateTransition">;

export type PumpEffect = { pumpId: string; from: AssetStatus; to: AssetStatus } | null;

/** Statuses in which a fault still keeps its pump out of service. */
const FAULT_OPEN: TicketStatus[] = ["OPEN", "PENDING_APPROVAL", "APPROVED", "TRIAGED", "INVESTIGATING", "ESCALATED", "RESOLVED"];
const PARKED: AssetStatus[] = ["ISSUE", "MAINTENANCE"];

export type FaultStep = "repairing" | "back_in_service";

/** Pure: what a fault-flow step does to a pump in `current`, given whether other faults are open. */
export function pumpStatusAfter(step: FaultStep, current: AssetStatus, otherFaultsOpen: boolean): AssetStatus | null {
  if (!PARKED.includes(current)) return null;
  if (step === "repairing") return current === "MAINTENANCE" ? null : "MAINTENANCE";
  if (otherFaultsOpen) return null;
  return "ACTIVE";
}

/**
 * Pure: how a fault's pump stands, in words, for the ticket page and the inbox.
 * Null for other categories or when the ticket has no pump.
 */
export function pumpRepairState(category: string, ticketStatus: string, pumpStatus: AssetStatus | null | undefined): { label: string; tone: "bad" | "warn" | "good" | "muted"; hint: string } | null {
  if (category !== "EQUIPMENT_FAULT" || !pumpStatus) return null;
  const closed = ticketStatus === "CLOSED" || ticketStatus === "REJECTED";
  switch (pumpStatus) {
    case "ISSUE":
      return { label: "Out of service", tone: "bad", hint: "Waiting for someone to start the repair." };
    case "MAINTENANCE":
      return { label: "Under repair", tone: "warn", hint: closed ? "Another fault on this pump is still open." : "Goes back into service once the fix is verified." };
    case "OFFLINE":
      return { label: "Offline", tone: "muted", hint: "Switched offline by hand; the fault flow doesn't move it." };
    default:
      return { label: "In service", tone: "good", hint: closed ? "Back in service after the fix was verified." : "The pump is still selling." };
  }
}

/** Apply a fault step to the ticket's pump inside the caller's transaction. */
export async function applyPumpStep(
  tx: Tx,
  t: { id: string; tenantId: string; category: string; pumpId: string | null },
  step: FaultStep,
  actorId: string,
): Promise<PumpEffect> {
  if (t.category !== "EQUIPMENT_FAULT" || !t.pumpId) return null;
  const pump = await tx.pump.findUnique({ where: { id: t.pumpId }, select: { id: true, tenantId: true, status: true } });
  if (!pump || pump.tenantId !== t.tenantId) return null;
  const others = step === "back_in_service"
    ? await tx.ticket.count({ where: { tenantId: t.tenantId, pumpId: pump.id, category: "EQUIPMENT_FAULT", id: { not: t.id }, status: { in: FAULT_OPEN } } })
    : 0;
  const to = pumpStatusAfter(step, pump.status, others > 0);
  if (!to) return null;
  await tx.pump.update({ where: { id: pump.id }, data: { status: to } });
  await tx.stateTransition.create({
    data: {
      tenantId: t.tenantId, aggregateType: "Pump", aggregateId: pump.id,
      action: step === "repairing" ? "fault_repairing" : "fault_cleared",
      fromState: pump.status, toState: to, actorId,
      reason: `Equipment fault ${t.id}`,
    },
  });
  return { pumpId: pump.id, from: pump.status, to };
}
