import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { buildScorecards, type ScorecardShift } from "@/lib/shared/attendant-scorecard";
import { addDays, businessDateOf, daysBetween, toDbDate, zBusinessDate, type BusinessDate } from "@/lib/shared/time";
import { getTenantPolicy } from "@/lib/tenant/policy";

/**
 * STN-012: loads closed nozzle shifts for a period (optionally one station,
 * or the stations of the organisation in scope) with the pump price of each
 * shift's day, and builds the attendant scorecards from them.
 */
export const MAX_SCORECARD_DAYS = 92;

export const ScorecardQuery = z.object({
  from: zBusinessDate().optional(),
  to: zBusinessDate().optional(),
  stationId: z.string().min(1).optional(),
});

export async function attendantScorecards(input: { tenantId: string; from?: BusinessDate; to?: BusinessDate; stationId?: string | null; orgId?: string | null; /** Only these stations (the "my card" view). */ stationIds?: string[] | null; now?: Date }) {
  const policy = await getTenantPolicy(input.tenantId);
  const today = businessDateOf(input.now ?? new Date(), policy.timezone);
  const to = input.to ?? today;
  const from = input.from ?? addDays(to, -29);
  if (daysBetween(from, to) < 0) throw new DomainError(400, "validation_error", "The start date must be on or before the end date.");
  if (daysBetween(from, to) >= MAX_SCORECARD_DAYS) throw new DomainError(400, "validation_error", `Choose at most ${MAX_SCORECARD_DAYS} days.`);

  const stations = await prisma.station.findMany({
    where: {
      tenantId: input.tenantId,
      ...(input.orgId ? { organizationId: input.orgId } : {}),
      ...(input.stationId ? { id: input.stationId } : input.stationIds ? { id: { in: input.stationIds } } : {}),
    },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  if (input.stationId && !stations.length) throw new DomainError(404, "not_found", "Station not found.");
  const stationIds = stations.map((s) => s.id);
  const stationName = new Map(stations.map((s) => [s.id, s.name]));

  const rows = stationIds.length
    ? await prisma.shiftLog.findMany({
        where: { tenantId: input.tenantId, closingMeter: { not: null }, shiftDate: { gte: toDbDate(from), lte: toDbDate(to) }, nozzle: { pump: { stationId: { in: stationIds } } } },
        orderBy: [{ shiftDate: "asc" }, { createdAt: "asc" }],
        take: 20_000,
        select: {
          id: true,
          shiftDate: true,
          createdAt: true,
          closedAt: true,
          litersSold: true,
          declaredCash: true,
          declaredPos: true,
          declaredTransfer: true,
          varianceCash: true,
          reconciledAt: true,
          meterResetReason: true,
          attendant: { select: { id: true, firstName: true, lastName: true, email: true } },
          nozzle: { select: { name: true, pump: { select: { name: true, stationId: true, tank: { select: { productType: true } } } } } },
        },
      })
    : [];

  // Every price that could apply in the window: the last one before it and those inside it.
  const prices = stationIds.length
    ? await prisma.priceControl.findMany({
        where: { tenantId: input.tenantId, stationId: { in: stationIds }, effectiveFrom: { lte: toDbDate(addDays(to, 1)) } },
        orderBy: { effectiveFrom: "asc" },
        select: { stationId: true, productType: true, pricePerLiter: true, effectiveFrom: true },
      })
    : [];
  const byKey = new Map<string, { at: number; price: number }[]>();
  for (const p of prices) {
    const k = `${p.stationId}:${p.productType}`;
    const list = byKey.get(k) ?? [];
    list.push({ at: p.effectiveFrom.getTime(), price: Number(p.pricePerLiter) });
    byKey.set(k, list);
  }
  // Same rule as shift reconcile: the latest price effective on or before the shift date.
  const priceOn = (stationId: string, product: string, day: Date): number | null => {
    const list = byKey.get(`${stationId}:${product}`);
    if (!list) return null;
    let found: number | null = null;
    for (const p of list) {
      if (p.at <= day.getTime()) found = p.price;
      else break;
    }
    return found;
  };

  const shifts: ScorecardShift[] = rows.map((r) => {
    const name = [r.attendant.firstName, r.attendant.lastName].filter(Boolean).join(" ") || r.attendant.email;
    const stationId = r.nozzle.pump.stationId;
    return {
      id: r.id,
      attendantId: r.attendant.id,
      attendantName: name,
      stationId,
      stationName: stationName.get(stationId) ?? "",
      nozzleName: `${r.nozzle.pump.name} ${r.nozzle.name}`,
      shiftDate: r.shiftDate.toISOString().slice(0, 10),
      openedAt: r.createdAt,
      closedAt: r.closedAt,
      litersSold: Number(r.litersSold ?? 0),
      declared: Number(r.declaredCash ?? 0) + Number(r.declaredPos ?? 0) + Number(r.declaredTransfer ?? 0),
      pricePerLiter: priceOn(stationId, r.nozzle.pump.tank.productType, r.shiftDate),
      reconciledShortOver: r.reconciledAt ? Number(r.varianceCash) : null,
      meterReset: !!r.meterResetReason,
    };
  });

  const { cards, summary } = buildScorecards(shifts, { cashTolerance: policy.tolerances.cashShort });
  return { from, to, stations, cashTolerance: policy.tolerances.cashShort, truncated: rows.length >= 20_000, summary, cards };
}

export type AttendantScorecardsResult = Awaited<ReturnType<typeof attendantScorecards>>;

/**
 * Q26 follow-up ("my card"): the signed-in attendant's own scorecard, and
 * nobody else's. Scored against the stations they worked at in the period, so
 * "share of shortages" and the speed comparison stay meaningful, but only
 * their own card is returned: no colleague names, no per-person figures.
 */
export async function myScorecard(input: { tenantId: string; userId: string; from?: BusinessDate; to?: BusinessDate; now?: Date }) {
  const policy = await getTenantPolicy(input.tenantId);
  const to = input.to ?? businessDateOf(input.now ?? new Date(), policy.timezone);
  const from = input.from ?? addDays(to, -29);
  if (daysBetween(from, to) < 0) throw new DomainError(400, "validation_error", "The start date must be on or before the end date.");
  if (daysBetween(from, to) >= MAX_SCORECARD_DAYS) throw new DomainError(400, "validation_error", `Choose at most ${MAX_SCORECARD_DAYS} days.`);

  const worked = await prisma.shiftLog.findMany({
    where: { tenantId: input.tenantId, attendantId: input.userId, closingMeter: { not: null }, shiftDate: { gte: toDbDate(from), lte: toDbDate(to) } },
    distinct: ["nozzleId"],
    select: { nozzle: { select: { pump: { select: { stationId: true } } } } },
    take: 500,
  });
  const stationIds = [...new Set(worked.map((w) => w.nozzle.pump.stationId))];
  if (!stationIds.length) return { from, to, cashTolerance: policy.tolerances.cashShort, card: null };
  const all = await attendantScorecards({ tenantId: input.tenantId, from, to, stationIds, now: input.now });
  return { from, to, cashTolerance: all.cashTolerance, card: all.cards.find((c) => c.attendantId === input.userId) ?? null };
}

export type MyScorecardResult = Awaited<ReturnType<typeof myScorecard>>;
