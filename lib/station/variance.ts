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

export type TankVariance = { tankId: string; name: string; product: ProductType; dipLitres: number; meterLitres: number; diffLitres: number; pct: number; limitPct: number; over: boolean };

/** Dip vs meter per tank, where meters were read. % is of meter litres. */
export function tankVariances(summary: DaySummary, policy: TenantPolicyDoc): TankVariance[] {
  return summary.tanks
    .filter((t) => t.meterLitres > 0)
    .map((t) => {
      const product = t.product as ProductType;
      const diff = r2(t.litresSold - t.meterLitres);
      const pct = r2((Math.abs(diff) / t.meterLitres) * 100);
      const limitPct = policy.tolerances.stockVariancePct[product];
      return { tankId: t.tankId, name: t.name, product, dipLitres: t.litresSold, meterLitres: t.meterLitres, diffLitres: diff, pct, limitPct, over: pct > limitPct };
    });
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
      description: `Dip sales ${v.dipLitres.toLocaleString("en-NG")} L, meter sales ${v.meterLitres.toLocaleString("en-NG")} L: ${v.diffLitres > 0 ? "dip higher" : "meter higher"} by ${Math.abs(v.diffLitres).toLocaleString("en-NG")} L (${v.pct}%), beyond the ${v.limitPct}% ${v.product} tolerance.`,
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
