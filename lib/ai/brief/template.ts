import type { BriefFacts } from "./facts";
import type { BriefNarrative } from "./prompt";

/** Deterministic brief used when AI is off, over budget, or its answer fails the grounding check. */
export function templateBrief(f: BriefFacts): BriefNarrative {
  const highlights: string[] = [];
  const watchouts: string[] = [];
  const actions: string[] = [];
  let headline = `Quiet day on ${f.forDate}.`;
  const s = f.station;
  if (s && s.salesEntries > 0) {
    headline = `Sales on ${f.forDate}: ${s.revenue.display} from ${s.litres.display}` + (s.vsSevenDayAverage ? ` (${s.vsSevenDayAverage.display} vs the 7-day average).` : ".");
    if (s.byStation[0]) highlights.push(`Top station: ${s.byStation[0].station} with ${s.byStation[0].revenue.display}.`);
    if (s.byProduct[0]) highlights.push(`Best product: ${s.byProduct[0].product}, ${s.byProduct[0].litres.display}.`);
  }
  if (s) {
    for (const t of s.lowStock.slice(0, 2)) {
      watchouts.push(`${t.station} ${t.product} is at ${t.percentFull.display}` + (t.daysOfCover ? ` (about ${t.daysOfCover.display} days of cover).` : "."));
    }
    if (s.lowStock.length) actions.push("Order product for the low tanks.");
    if (s.pendingSalesApprovals) {
      watchouts.push(`${s.pendingSalesApprovals} sales entries are waiting for approval.`);
      actions.push("Review and approve pending sales.");
    }
    if (s.pendingExpenseApprovals) watchouts.push(`${s.pendingExpenseApprovals} expenses are waiting for approval.`);
  }
  const fl = f.fleet;
  if (fl) {
    if (fl.deliveries) highlights.push(`${fl.deliveries} deliveries despatched (${fl.litresDespatched.display}).`);
    if (fl.unpaidDeliveries) {
      watchouts.push(`${fl.outstandingReceivables.display} is still owed on ${fl.unpaidDeliveries} deliveries.`);
      actions.push("Follow up the largest unpaid deliveries.");
    }
  }
  return { headline, highlights: highlights.slice(0, 3), watchouts: watchouts.slice(0, 3), actions: actions.slice(0, 3) };
}
