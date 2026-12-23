import { prisma } from "@/lib/db/client";
import { parseEntitlements, type Entitlements } from "./entitlements";
import { selfServeBillingEnabled } from "./access";
import { billingTrialDays } from "./provision";
import { koboJson } from "./money";
import { SYSTEM_PLAN_CODES } from "./subscribe";

/**
 * SS-002 (`23` §3.1 step 3): the workspace wizard asks which modules the
 * business needs and how many stations and trucks it runs, then suggests the
 * cheapest plan on sale that covers it. The trial itself always includes
 * everything; the suggestion is what the owner is shown at "Choose plan".
 */
export type WorkspaceNeeds = { modules: Array<"STATION" | "FLEET">; stations: number; trucks: number };
export type PlanOption = { code: string; name: string; description: string | null; interval: string; priceKobo: string | null; entitlements: Entitlements };

const covers = (limit: number | null, need: number) => limit === null || limit >= need;

/** Pure: cheapest plan whose modules and limits cover the needs; null when none does (talk to sales). */
export function suggestPlan(needs: WorkspaceNeeds, plans: PlanOption[]): { code: string; reason: string } | null {
  const fits = plans.filter((p) =>
    needs.modules.every((m) => p.entitlements.modules.includes(m)) &&
    (!needs.modules.includes("STATION") || covers(p.entitlements.stations, Math.max(1, needs.stations))) &&
    (!needs.modules.includes("FLEET") || covers(p.entitlements.trucks, Math.max(1, needs.trucks))),
  );
  if (!fits.length) return null;
  const best = [...fits].sort((a, b) => Number(BigInt(a.priceKobo ?? "0") - BigInt(b.priceKobo ?? "0")))[0];
  const parts: string[] = [];
  if (needs.modules.includes("STATION")) parts.push(`${Math.max(1, needs.stations)} station${needs.stations === 1 ? "" : "s"}`);
  if (needs.modules.includes("FLEET")) parts.push(`${Math.max(1, needs.trucks)} truck${needs.trucks === 1 ? "" : "s"}`);
  return { code: best.code, reason: `The lowest-priced plan that covers ${parts.join(" and ")}.` };
}

/** Plans on sale (newest active version each), for the public wizard. */
export async function saleablePlans(): Promise<PlanOption[]> {
  const plans = await prisma.billingPlan.findMany({
    where: { status: "ACTIVE", code: { notIn: [...SYSTEM_PLAN_CODES] } },
    orderBy: { sortOrder: "asc" },
    include: { versions: { where: { status: "ACTIVE" }, orderBy: { version: "desc" }, take: 1 } },
  });
  return plans
    .filter((p) => p.versions[0])
    .map((p) => ({
      code: p.code,
      name: p.name,
      description: p.description,
      interval: p.versions[0].interval,
      priceKobo: koboJson(p.versions[0].priceKobo),
      entitlements: parseEntitlements(p.versions[0].entitlements),
    }));
}

export async function wizardPlans(needs: WorkspaceNeeds) {
  if (!selfServeBillingEnabled()) return { billing: false as const, trialDays: null, plans: [], suggested: null };
  const [plans, trialDays] = await Promise.all([saleablePlans(), billingTrialDays()]);
  return { billing: true as const, trialDays, plans, suggested: suggestPlan(needs, plans) };
}
