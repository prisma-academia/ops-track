import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { formatDecimal } from "@/lib/format";

/**
 * STN-003 (US-3.2): pump totaliser readings. A nozzle's opening reading must
 * continue from its last closing reading; going backwards needs a reason
 * (meter replaced or reset). A forward jump means litres left the pump with no
 * shift open, which is returned so the screen can flag it.
 */
export async function lastClosingReading(nozzleId: string) {
  const last = await prisma.shiftLog.findFirst({
    where: { nozzleId, closingMeter: { not: null } },
    orderBy: [{ closedAt: "desc" }, { createdAt: "desc" }],
    select: { closingMeter: true },
  });
  return last?.closingMeter == null ? null : Number(last.closingMeter);
}

export async function checkOpeningReading(nozzleId: string, opening: number, resetReason?: string | null) {
  const previous = await lastClosingReading(nozzleId);
  if (previous === null) return { previous, unmeteredLitres: 0 };
  if (opening < previous && !resetReason?.trim()) {
    throw new DomainError(
      409,
      "meter_below_previous",
      `Opening reading ${formatDecimal(opening)} is below this nozzle's last closing reading ${formatDecimal(previous)}. If the meter was replaced or reset, give the reason.`,
    );
  }
  return { previous, unmeteredLitres: opening > previous ? Math.round((opening - previous) * 100) / 100 : 0 };
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export type MeterSummary = {
  litres: number;
  openShifts: Array<{ nozzle: string; pump: string }>;
  byTank: Record<string, number>;
};

/** Meter litres per tank for a station's business date, and the shifts still open. */
export async function meterSummary(tenantId: string, stationId: string, businessDate: Date): Promise<MeterSummary> {
  const shifts = await prisma.shiftLog.findMany({
    where: { tenantId, shiftDate: businessDate, nozzle: { pump: { stationId } } },
    select: { litersSold: true, closingMeter: true, nozzle: { select: { name: true, pump: { select: { name: true, tankId: true } } } } },
  });
  const byTank: Record<string, number> = {};
  let litres = 0;
  const openShifts: MeterSummary["openShifts"] = [];
  for (const s of shifts) {
    if (s.closingMeter === null) {
      openShifts.push({ nozzle: s.nozzle.name, pump: s.nozzle.pump.name });
      continue;
    }
    const l = Number(s.litersSold ?? 0);
    litres += l;
    byTank[s.nozzle.pump.tankId] = r2((byTank[s.nozzle.pump.tankId] ?? 0) + l);
  }
  return { litres: r2(litres), openShifts, byTank };
}
