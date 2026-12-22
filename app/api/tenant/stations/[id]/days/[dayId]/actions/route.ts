import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { actOnDay, DAY_ACTIONS } from "@/lib/station/day";
import { serialiseDay } from "@/lib/station/day-api";

type Ctx = { params: Promise<{ id: string; dayId: string }> };
const Body = z.object({
  action: z.enum(DAY_ACTIONS as [string, ...string[]]),
  reason: z.string().trim().max(500).optional().nullable(),
  version: z.number().int().positive().optional(),
});

/** STN-001: move a day through its lifecycle. */
export async function POST(request: Request, ctx: Ctx) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(undefined, "STATION");
    const { id: stationId, dayId } = await ctx.params;
    const body = Body.parse(await request.json());
    const exists = await prisma.stationDay.findFirst({ where: { id: dayId, tenantId: actor.tenantId, stationId }, select: { status: true } });
    if (!exists) throw new DomainError(404, "not_found", "Station day not found.");
    const day = await actOnDay(actor, dayId, body.action as (typeof DAY_ACTIONS)[number], { reason: body.reason, version: body.version });
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: `station.day.${body.action}`,
      tenantId: actor.tenantId,
      targetType: "StationDay",
      targetId: day.id,
      before: { status: exists.status },
      after: { status: day.status, reason: body.reason ?? null },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok(serialiseDay(day, actor));
  } catch (e) {
    return handleError(e);
  }
}
