import type { ProductType } from "@/lib/generated/prisma/client";
import { EXCEPTION_RULES } from "@/lib/exceptions/rules";
import type { prisma } from "@/lib/db/client";
import type { TenantPolicyDoc } from "@/lib/tenant/policy";
import type { DaySummary } from "./day";

/**
 * STN-005 (US-3.3): differences beyond the tenant's tolerances become
 * exceptions (tickets) the moment a day is submitted. Within tolerance, nothing
 * is raised. A resubmitted day updates its open exceptions and resolves the
 * ones that are now within tolerance; exceptions people already closed stay closed.
 */
const r2 = (v: number) => Math.round(v * 100) / 100;

export type TankVariance = {
  tankId: string;
  name: string;
  product: ProductType;
  dipLitres: number;
  meterLitres: number;
  diffLitres: number;
  pct: number;
  limitPct: number;
  over: boolean;
  /** Where the dip side came from: the day's tank sheet, or the session closings. */
  source: "tank_sheet" | "sessions";
};

/**
 * Dip vs meter per tank, where meters were read. % is of meter litres.
 *
 * STN-002/STN-005: when the day's tank sheet is in the summary and the tank was
 * closed for the day, its figures win: dip sales there count deliveries and
 * inter-station transfers (INV-003) and the carried opening, so the exception
 * shows the same book-vs-closing variance as the sheet the reviewer reads.
 * Without a sheet line (no closing, or a day frozen before sheets) the session
 * closings are used as before.
 */
export function tankVariances(summary: DaySummary, policy: TenantPolicyDoc): TankVariance[] {
  const sheet = new Map((summary.tankSheet ?? []).map((l) => [l.tankId, l]));
  return summary.tanks
    .filter((t) => t.meterLitres > 0)
    .map((t): TankVariance => {
      const line = sheet.get(t.tankId);
      if (line && line.closingFinal && line.dipSales !== null && line.variance !== null && line.meterSales > 0) {
        const product = t.product as ProductType;
        const diff = r2(-line.variance);
        const pct = r2((Math.abs(diff) / line.meterSales) * 100);
        const limitPct = policy.tolerances.stockVariancePct[product];
        return { tankId: t.tankId, name: t.name, product, dipLitres: line.dipSales, meterLitres: line.meterSales, diffLitres: diff, pct, limitPct, over: pct > limitPct, source: "tank_sheet" };
      }
      return sessionVariance(t, policy);
    });
}

function sessionVariance(t: DaySummary["tanks"][number], policy: TenantPolicyDoc): TankVariance {
  const product = t.product as ProductType;
  const diff = r2(t.litresSold - t.meterLitres);
  const pct = r2((Math.abs(diff) / t.meterLitres) * 100);
  const limitPct = policy.tolerances.stockVariancePct[product];
  return { tankId: t.tankId, name: t.name, product, dipLitres: t.litresSold, meterLitres: t.meterLitres, diffLitres: diff, pct, limitPct, over: pct > limitPct, source: "sessions" };
}

type Wanted = {
  key: string;
  category: "INVENTORY_VARIANCE" | "CASH_DISCREPANCY";
  title: string;
  description: string;
  variance?: { tankId: string; expected: number; actual: number; diff: number };
};

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

export function wantedExceptions(dayId: string, date: string, summary: DaySummary, policy: TenantPolicyDoc, explanation: string | null): Wanted[] {
  const out: Wanted[] = [];
  for (const v of tankVariances(summary, policy)) {
    if (!v.over) continue;
    out.push({
      key: `day:${dayId}:tank:${v.tankId}:dip-meter`,
      category: "INVENTORY_VARIANCE",
      title: `${v.name}: dip and meter differ by ${Math.abs(v.diffLitres).toLocaleString("en-NG")} L on ${date}`,
      description: `Dip sales ${v.dipLitres.toLocaleString("en-NG")} L, meter sales ${v.meterLitres.toLocaleString("en-NG")} L: ${v.diffLitres > 0 ? "dip higher" : "meter higher"} by ${Math.abs(v.diffLitres).toLocaleString("en-NG")} L (${v.pct}%), beyond the ${v.limitPct}% ${v.product} tolerance.${v.source === "tank_sheet" ? " From the day's tank sheet (opening, receipts and transfers, closing dip)." : ""}`,
      variance: { tankId: v.tankId, expected: v.meterLitres, actual: v.dipLitres, diff: v.diffLitres },
    });
  }
  const gap = summary.tenders.shortOver;
  if (summary.sales.count > 0 && Math.abs(gap) > policy.tolerances.cashShort) {
    out.push({
      key: `day:${dayId}:cash`,
      category: "CASH_DISCREPANCY",
      title: `Tenders ${gap < 0 ? "short" : "over"} by ${naira(Math.abs(gap))} on ${date}`,
      description: `Sales ${naira(summary.sales.amount)}, tenders ${naira(summary.tenders.total)}, beyond the ${naira(policy.tolerances.cashShort)} tolerance.${explanation ? ` Station's explanation: ${explanation}` : ""}`,
    });
  }
  return out;
}

/** The tenant-guarded client or one of its transactions. */
type Tx = Pick<typeof prisma, "ticket">;

/** Create, refresh or resolve the day's exceptions. Run inside the submit transaction. */
export async function syncDayExceptions(
  tx: Tx,
  input: { tenantId: string; stationId: string; dayId: string; date: string; raisedById: string; summary: DaySummary; policy: TenantPolicyDoc; explanation: string | null },
) {
  const wanted = wantedExceptions(input.dayId, input.date, input.summary, input.policy, input.explanation);
  const existing = await tx.ticket.findMany({ where: { tenantId: input.tenantId, stationDayId: input.dayId, sourceKey: { not: null } }, select: { id: true, sourceKey: true, status: true } });
  const byKey = new Map(existing.map((e) => [e.sourceKey!, e]));
  let raised = 0;
  for (const w of wanted) {
    const prior = byKey.get(w.key);
    if (!prior) {
      await tx.ticket.create({
        data: {
          tenantId: input.tenantId,
          stationId: input.stationId,
          raisedById: input.raisedById,
          category: w.category,
          severity: EXCEPTION_RULES[w.category].severity,
          origin: "SYSTEM",
          title: w.title,
          description: w.description,
          status: "OPEN",
          stationDayId: input.dayId,
          sourceKey: w.key,
          ...(w.variance
            ? { varianceLog: { create: { tenantId: input.tenantId, varianceType: "DIP_VS_METER", expectedVolume: w.variance.expected, actualVolume: w.variance.actual, varianceVolume: w.variance.diff, tankId: w.variance.tankId } } }
            : {}),
        },
      });
      raised++;
    } else if (prior.status === "OPEN" || prior.status === "PENDING_APPROVAL") {
      await tx.ticket.update({ where: { id: prior.id }, data: { title: w.title, description: w.description } });
    }
  }
  const keep = new Set(wanted.map((w) => w.key));
  const cleared = existing.filter((e) => !keep.has(e.sourceKey!) && e.status === "OPEN").map((e) => e.id);
  if (cleared.length) {
    await tx.ticket.updateMany({ where: { id: { in: cleared } }, data: { status: "RESOLVED", remark: "Within tolerance after the day was corrected and resubmitted." } });
  }
  return { raised, cleared: cleared.length };
}
