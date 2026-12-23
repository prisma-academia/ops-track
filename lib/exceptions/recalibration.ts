import type { Tx } from "@/lib/ledger/post";
import { EXCEPTION_RULES, dueAtFor } from "./rules";

/**
 * EXC-001 (L13): a stock variance closed as METER_ERROR ("the meters are
 * wrong, not the stock") leaves work behind: the meters on that tank's pumps
 * have to be recalibrated. Verifying the resolution opens one EQUIPMENT_FAULT
 * task per pump drawing from the tank, closed with "Calibrated" once a
 * calibration (litre test) is done. The pumps keep selling: a meter error
 * doesn't take a pump out of service, so the tasks don't move pump status.
 *
 * Idempotent per exception and pump (sourceKey).
 */
export const recalibrationKey = (exceptionId: string, pumpId: string) => `exception:${exceptionId}:recalibrate:${pumpId}`;

export async function raiseRecalibrationTasks(
  tx: Pick<Tx, "varianceLog" | "pump" | "ticket">,
  t: { id: string; tenantId: string; stationId: string; category: string },
  resolutionType: string | null,
  actorId: string,
  now: Date,
): Promise<string[]> {
  if (t.category !== "INVENTORY_VARIANCE" || resolutionType !== "METER_ERROR") return [];
  const v = await tx.varianceLog.findUnique({ where: { ticketId: t.id }, select: { tankId: true, tank: { select: { name: true } } } });
  if (!v?.tankId) return [];
  const pumps = await tx.pump.findMany({ where: { tenantId: t.tenantId, tankId: v.tankId, status: { not: "OFFLINE" } }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  const severity = EXCEPTION_RULES.EQUIPMENT_FAULT.severity;
  const created: string[] = [];
  for (const p of pumps) {
    const sourceKey = recalibrationKey(t.id, p.id);
    const existing = await tx.ticket.findUnique({ where: { sourceKey }, select: { id: true } });
    if (existing) continue;
    const task = await tx.ticket.create({
      data: {
        tenantId: t.tenantId,
        stationId: t.stationId,
        raisedById: actorId,
        category: "EQUIPMENT_FAULT",
        severity,
        dueAt: dueAtFor(severity, now),
        origin: "SYSTEM",
        title: `Recalibrate ${p.name} (${v.tank?.name ?? "tank"} meter error)`,
        description: `A stock variance on ${v.tank?.name ?? "the tank"} was closed as a meter error. Calibrate ${p.name}'s meters, record the calibration as a litre test, then resolve this as "Calibrated".`,
        status: "OPEN",
        pumpId: p.id,
        sourceKey,
      },
      select: { id: true },
    });
    created.push(task.id);
  }
  return created;
}
