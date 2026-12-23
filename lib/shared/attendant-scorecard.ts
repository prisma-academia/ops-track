/**
 * STN-012 (`todov1/13` S4): attendant scorecards with fair accountability.
 * Pure: the loader (lib/station/scorecards.ts) passes in closed nozzle shifts
 * with the pump price of their day, and gets back one card per attendant with
 * its numbers and the plain-language reasons behind them.
 *
 * Fairness rules (so a card never blames someone for what they didn't control):
 *  - Short/over is the reviewer's reconciled figure when the shift was
 *    reconciled, otherwise declarations − litres × price of the day.
 *  - A shift with no price for its day is not scored; it is listed instead.
 *  - A shift within the policy's cash tolerance counts as clean.
 *  - Meter resets are shown, never counted against the attendant.
 *  - Variance share is the attendant's part of all shortages in the period at
 *    the stations in view, so one bad day is put in proportion.
 */

export type ScorecardShift = {
  id: string;
  attendantId: string;
  attendantName: string;
  stationId: string;
  stationName: string;
  nozzleName: string;
  shiftDate: string;
  openedAt: Date;
  closedAt: Date | null;
  litersSold: number;
  declared: number;
  /** Pump price for the shift's product on its day, or null when none was set. */
  pricePerLiter: number | null;
  /** Reviewer's figure (declared − expected) once reconciled. */
  reconciledShortOver: number | null;
  meterReset: boolean;
};

export type AttendantScorecard = {
  attendantId: string;
  name: string;
  stations: string[];
  shifts: number;
  scoredShifts: number;
  unpricedShifts: number;
  reconciledShifts: number;
  litersSold: number;
  expectedValue: number;
  declaredValue: number;
  /** Negative = short, positive = over. */
  shortOver: number;
  totalShort: number;
  totalOver: number;
  shortShifts: number;
  cleanShifts: number;
  /** % of scored shifts within tolerance, or null with nothing scored. */
  cleanRate: number | null;
  /** % of all shortages in view that fell on this attendant. */
  varianceShare: number | null;
  hoursOnShift: number;
  litersPerHour: number | null;
  meterResets: number;
  worst: { shiftId: string; date: string; station: string; nozzle: string; amount: number } | null;
  /** Plain-language explanations of the numbers, most important first. */
  reasons: string[];
  /** "good" | "watch" | "act", from the clean rate and size of shortages. */
  standing: "good" | "watch" | "act";
};

export type ScorecardSummary = {
  attendants: number;
  shifts: number;
  litersSold: number;
  shortOver: number;
  totalShort: number;
  litersPerHour: number | null;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const naira = (n: number) => `₦${Math.round(Math.abs(n)).toLocaleString("en-NG")}`;
const pct = (n: number) => `${Math.round(n)}%`;

/** Short/over for one shift, or null when it can't be scored fairly. */
export function shiftShortOver(s: Pick<ScorecardShift, "declared" | "litersSold" | "pricePerLiter" | "reconciledShortOver">): number | null {
  if (s.reconciledShortOver !== null) return s.reconciledShortOver;
  if (s.pricePerLiter === null) return null;
  return round2(s.declared - s.litersSold * s.pricePerLiter);
}

export function buildScorecards(shifts: readonly ScorecardShift[], opts: { cashTolerance: number }): { cards: AttendantScorecard[]; summary: ScorecardSummary } {
  const tolerance = Math.max(0, opts.cashTolerance);
  const groups = new Map<string, ScorecardShift[]>();
  for (const s of shifts) {
    const list = groups.get(s.attendantId) ?? [];
    list.push(s);
    groups.set(s.attendantId, list);
  }

  let allShort = 0;
  const partial = [...groups.entries()].map(([attendantId, list]) => {
    let litersSold = 0, expectedValue = 0, declaredValue = 0, shortOver = 0, totalShort = 0, totalOver = 0;
    let scored = 0, unpriced = 0, reconciled = 0, shortShifts = 0, clean = 0, resets = 0, ms = 0, timedLiters = 0;
    let worst: AttendantScorecard["worst"] = null;
    for (const s of list) {
      litersSold += s.litersSold;
      declaredValue += s.declared;
      if (s.meterReset) resets++;
      if (s.reconciledShortOver !== null) reconciled++;
      if (s.closedAt && s.closedAt > s.openedAt) {
        ms += s.closedAt.getTime() - s.openedAt.getTime();
        timedLiters += s.litersSold;
      }
      const so = shiftShortOver(s);
      if (so === null) {
        unpriced++;
        continue;
      }
      scored++;
      expectedValue += s.declared - so;
      shortOver += so;
      if (so < 0) {
        totalShort += -so;
        if (-so > tolerance) shortShifts++;
        if (!worst || so < worst.amount) worst = { shiftId: s.id, date: s.shiftDate, station: s.stationName, nozzle: s.nozzleName, amount: round2(so) };
      } else totalOver += so;
      if (Math.abs(so) <= tolerance) clean++;
    }
    allShort += totalShort;
    const hours = ms / 3_600_000;
    return {
      attendantId,
      name: list[0].attendantName,
      stations: [...new Set(list.map((s) => s.stationName))].sort(),
      shifts: list.length,
      scoredShifts: scored,
      unpricedShifts: unpriced,
      reconciledShifts: reconciled,
      litersSold: round2(litersSold),
      expectedValue: round2(expectedValue),
      declaredValue: round2(declaredValue),
      shortOver: round2(shortOver),
      totalShort: round2(totalShort),
      totalOver: round2(totalOver),
      shortShifts,
      cleanShifts: clean,
      cleanRate: scored ? round2((clean / scored) * 100) : null,
      hoursOnShift: round2(hours),
      litersPerHour: hours >= 0.25 ? round2(timedLiters / hours) : null,
      meterResets: resets,
      worst,
    };
  });

  const totalLiters = partial.reduce((a, c) => a + c.litersSold, 0);
  const totalHours = partial.reduce((a, c) => a + c.hoursOnShift, 0);
  const avgSpeed = totalHours >= 0.25 ? partial.reduce((a, c) => a + (c.litersPerHour !== null ? c.litersPerHour * c.hoursOnShift : 0), 0) / totalHours : null;

  const cards: AttendantScorecard[] = partial.map((c) => {
    const varianceShare = allShort > 0 ? round2((c.totalShort / allShort) * 100) : null;
    const reasons: string[] = [];
    if (c.scoredShifts === 0) reasons.push("No shift could be scored yet: no pump price was set for the days worked.");
    else if (c.shortShifts === 0) reasons.push(`${c.scoredShifts === 1 ? "The one scored shift was" : `All ${c.scoredShifts} scored shifts were`} within the ${naira(tolerance)} cash tolerance or over.`);
    else reasons.push(`Short beyond the ${naira(tolerance)} tolerance on ${c.shortShifts} of ${c.scoredShifts} scored shifts (${naira(c.totalShort)} short in total).`);
    if (c.worst && -c.worst.amount > tolerance) reasons.push(`Largest shortage ${naira(c.worst.amount)} on ${c.worst.date} at ${c.worst.station} (${c.worst.nozzle}).`);
    if (varianceShare !== null && c.totalShort > 0) reasons.push(`${pct(varianceShare)} of all shortages in this period at these stations.`);
    if (c.totalOver > 0) reasons.push(`Over by ${naira(c.totalOver)} in total: cash over is reported, not rewarded, as it can hide pricing or recording errors.`);
    if (c.litersPerHour !== null && avgSpeed) {
      const diff = ((c.litersPerHour - avgSpeed) / avgSpeed) * 100;
      if (Math.abs(diff) >= 15) reasons.push(`${Math.round(c.litersPerHour).toLocaleString("en-NG")} L per hour on shift, ${pct(Math.abs(diff))} ${diff > 0 ? "above" : "below"} the average here (busy pumps and quiet hours affect this).`);
    }
    if (c.unpricedShifts) reasons.push(`${c.unpricedShifts} shift${c.unpricedShifts === 1 ? "" : "s"} not scored because no pump price was set for that day.`);
    if (c.meterResets) reasons.push(`${c.meterResets} meter reset${c.meterResets === 1 ? "" : "s"} recorded with a reason; not counted against the attendant.`);
    if (c.scoredShifts > c.reconciledShifts) reasons.push(`${c.scoredShifts - c.reconciledShifts} shift${c.scoredShifts - c.reconciledShifts === 1 ? "" : "s"} not yet reconciled by a reviewer: figures use the day's price and may change.`);

    const cleanRate = c.cleanRate ?? 100;
    const standing: AttendantScorecard["standing"] = c.scoredShifts === 0 ? "good" : cleanRate < 70 || ((varianceShare ?? 0) >= 50 && c.shortShifts >= 2) ? "act" : cleanRate < 90 ? "watch" : "good";
    return { ...c, varianceShare, reasons, standing };
  });

  const order = { act: 0, watch: 1, good: 2 } as const;
  cards.sort((a, b) => order[a.standing] - order[b.standing] || a.shortOver - b.shortOver || a.name.localeCompare(b.name));

  return {
    cards,
    summary: {
      attendants: cards.length,
      shifts: shifts.length,
      litersSold: round2(totalLiters),
      shortOver: round2(cards.reduce((a, c) => a + c.shortOver, 0)),
      totalShort: round2(allShort),
      litersPerHour: avgSpeed === null ? null : round2(avgSpeed),
    },
  };
}
