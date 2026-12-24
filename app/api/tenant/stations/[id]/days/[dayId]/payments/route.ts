import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { requireDayRead } from "@/lib/station/day-api";
import { bulkReviewDayPayments, listDayPayments } from "@/lib/station/day-payments";

/** STN-006: POS and transfer payments recorded against the day's sales. */
export const GET = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  handler: async ({ actor, params }) => {
    requireDayRead(actor);
    return listDayPayments(actor, params.id, params.dayId);
  },
});

const Body = z.object({
  paymentIds: z.array(z.string().min(1)).min(1).max(500),
  status: z.enum(["APPROVED", "REJECTED"]),
  reason: z.string().trim().max(500).optional().nullable(),
});

/** Bulk verify or reject. Returns a result per payment. */
export const POST = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  body: Body,
  handler: async ({ actor, body, params, meta }) => {
    const { id: stationId, dayId } = params;
    const results = await bulkReviewDayPayments(actor, stationId, dayId, body);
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
    return results;
  },
});
