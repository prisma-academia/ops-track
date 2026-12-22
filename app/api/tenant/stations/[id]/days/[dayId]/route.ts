import { prisma } from "@/lib/db/client";
import { requireTenantActor } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { computeDaySummary, FROZEN } from "@/lib/station/day";
import { requireDayRead, serialiseDay } from "@/lib/station/day-api";
import { getTenantPolicy } from "@/lib/tenant/policy";

type Ctx = { params: Promise<{ id: string; dayId: string }> };

/** One day: frozen totals once submitted, live totals before; plus its history. */
export async function GET(_request: Request, ctx: Ctx) {
  try {
    const actor = await requireTenantActor(undefined, "STATION");
    requireDayRead(actor);
    const { id: stationId, dayId } = await ctx.params;
    const day = await prisma.stationDay.findFirst({ where: { id: dayId, tenantId: actor.tenantId, stationId } });
    if (!day) throw new DomainError(404, "not_found", "Station day not found.");
    const live = !FROZEN.has(day.status) || !day.summary;
    const policy = await getTenantPolicy(actor.tenantId);
    const summary = live ? await computeDaySummary(actor.tenantId, stationId, day.businessDate.toISOString().slice(0, 10), policy.timezone) : day.summary;
    const exceptions = await prisma.ticket.findMany({
      where: { tenantId: actor.tenantId, stationDayId: day.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, category: true, title: true, description: true, status: true, remark: true },
    });
    const history = await prisma.stateTransition.findMany({ where: { tenantId: actor.tenantId, aggregateType: "StationDay", aggregateId: day.id }, orderBy: { createdAt: "asc" } });
    const people = await prisma.tenantUser.findMany({
      where: { tenantId: actor.tenantId, id: { in: history.map((h) => h.actorId).filter((x): x is string => !!x) } },
      select: { id: true, firstName: true, lastName: true, email: true },
    });
    const name = new Map(people.map((p) => [p.id, [p.firstName, p.lastName].filter(Boolean).join(" ") || p.email]));
    return ok({
      ...serialiseDay(day, actor),
      summary,
      summaryIsLive: live,
      exceptions,
      history: history.map((h) => ({ action: h.action, from: h.fromState, to: h.toState, reason: h.reason, at: h.createdAt, by: h.actorId ? (name.get(h.actorId) ?? "Former user") : "System" })),
    });
  } catch (e) {
    return handleError(e);
  }
}
