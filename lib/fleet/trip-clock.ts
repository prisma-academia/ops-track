import { prisma } from "@/lib/db/client";
import { DEFAULT_DEMURRAGE_FREE_HOURS, median } from "@/lib/fleet/lane-analytics";

/**
 * FLT-003 / FLT-009 follow-up: the clocks on a trip that is on the road, for
 * the dispatch board.
 *
 *   ETA        departed (or loaded, or dispatched) + the lane's normal transit
 *              time: its standard hours, else the median of its finished trips
 *              in the last 90 days. No lane or no history: no ETA.
 *   late       not arrived and past the ETA.
 *   demurrage  arrived and still waiting: hours beyond the lane's free hours
 *              (24 h when not set), and the charge so far at the lane's rate.
 *              Reported only, as on the lane analytics page (FLT-009).
 */

const H = 3_600_000;
const r1 = (n: number) => Math.round(n * 10) / 10;

export type ClockTrip = { createdAt: Date; loadedAt: Date | null; departedAt: Date | null; arrivedAt: Date | null; freeHours: number | null; ratePerDay: number | null };
export type TripClock = { etaAt: string | null; normalTransitH: number | null; lateH: number | null; waitedH: number | null; freeH: number; demurrageH: number; demurrageCost: number };

/** Pure. */
export function tripClock(t: ClockTrip, normalTransitH: number | null, now: Date): TripClock {
  const freeH = t.freeHours ?? DEFAULT_DEMURRAGE_FREE_HOURS;
  const start = t.departedAt ?? t.loadedAt ?? t.createdAt;
  const eta = normalTransitH && normalTransitH > 0 ? new Date(start.getTime() + normalTransitH * H) : null;
  const lateH = !t.arrivedAt && eta && now > eta ? r1((now.getTime() - eta.getTime()) / H) : null;
  const waitedH = t.arrivedAt ? Math.max(0, (now.getTime() - t.arrivedAt.getTime()) / H) : null;
  const demurrageH = waitedH === null ? 0 : Math.max(0, waitedH - freeH);
  return {
    etaAt: eta ? eta.toISOString() : null,
    normalTransitH: normalTransitH === null ? null : r1(normalTransitH),
    lateH,
    waitedH: waitedH === null ? null : r1(waitedH),
    freeH,
    demurrageH: r1(demurrageH),
    demurrageCost: Math.round((demurrageH / 24) * (t.ratePerDay ?? 0) * 100) / 100,
  };
}

/** Normal transit hours per lane: the lane's standard time, else the median of its finished trips in the last 90 days. */
export async function laneTransitBenchmarks(tenantId: string, lanes: Array<{ id: string; standardTransitHours: number | null }>, now = new Date()): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  const need: string[] = [];
  for (const l of lanes) {
    if (out.has(l.id)) continue;
    if (l.standardTransitHours && l.standardTransitHours > 0) out.set(l.id, l.standardTransitHours);
    else need.push(l.id);
  }
  if (need.length) {
    const past = await prisma.transport.findMany({
      where: { tenantId, laneId: { in: need }, status: "COMPLETED", arrivedAt: { not: null }, completedAt: { gte: new Date(now.getTime() - 90 * 24 * H) } },
      select: { laneId: true, createdAt: true, loadedAt: true, departedAt: true, arrivedAt: true },
      take: 2000,
    });
    for (const id of need) {
      const hours = past
        .filter((p) => p.laneId === id)
        .map((p) => (p.arrivedAt!.getTime() - (p.departedAt ?? p.loadedAt ?? p.createdAt).getTime()) / H)
        .filter((x) => x > 0);
      out.set(id, median(hours));
    }
  }
  return out;
}
