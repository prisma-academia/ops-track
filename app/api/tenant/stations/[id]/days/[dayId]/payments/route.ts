import { z } from "zod";
import { requireTenantActor } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requireDayRead } from "@/lib/station/day-api";
import { bulkReviewDayPayments, listDayPayments } from "@/lib/station/day-payments";

type Ctx = { params: Promise<{ id: string; dayId: string }> };

/** STN-006: POS and transfer payments recorded against the day's sales. */
export async function GET(_request: Request, ctx: Ctx) {
  try {
    const actor = await requireTenantActor(undefined, "STATION");
    requireDayRead(actor);
    const { id: stationId, dayId } = await ctx.params;
    return ok(await listDayPayments(actor, stationId, dayId));
  } catch (e) {
    return handleError(e);
  }
}

const Body = z.object({
  paymentIds: z.array(z.string().min(1)).min(1).max(500),
  status: z.enum(["APPROVED", "REJECTED"]),
  reason: z.string().trim().max(500).optional().nullable(),
});

/** Bulk verify or reject. Returns a result per payment. */
export async function POST(request: Request, ctx: Ctx) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(undefined, "STATION");
    const { id: stationId, dayId } = await ctx.params;
    const body = Body.parse(await request.json());
    const results = await bulkReviewDayPayments(actor, stationId, dayId, body);
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "sales.review.bulk",
      tenantId: actor.tenantId,
      targetType: "StationDay",
      targetId: dayId,
      after: { status: body.status, reason: body.reason ?? null, done: results.filter((r) => r.ok).map((r) => r.paymentId), failed: results.filter((r) => !r.ok) },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok(results);
  } catch (e) {
    return handleError(e);
  }
}
