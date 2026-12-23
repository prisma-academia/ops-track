import { defineRoute } from "@/lib/api/define-route";
import { computeDaySummary, FROZEN } from "@/lib/station/day";
import { requireDayRead, serialiseDay } from "@/lib/station/day-api";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { stationDaysRepo, tenantScope } from "@/lib/db/repositories";

/** One day: frozen totals once submitted, live totals before; plus its history. */
export const GET = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  handler: async ({ actor, params }) => {
    requireDayRead(actor);
    const { id: stationId, dayId } = params;
    const repo = stationDaysRepo(tenantScope());
    const day = await repo.require(stationId, dayId);
    const live = !FROZEN.has(day.status) || !day.summary;
    const policy = await getTenantPolicy(actor.tenantId);
    const summary = live ? await computeDaySummary(actor.tenantId, stationId, day.businessDate.toISOString().slice(0, 10), policy.timezone) : day.summary;
    const exceptions = await repo.exceptions(day.id);
    const history = await repo.history(day.id);
    return { ...serialiseDay(day, actor), summary, summaryIsLive: live, exceptions, history };
  },
});
