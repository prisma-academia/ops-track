import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { audit, requestMeta } from "@/lib/auth/audit";
import { requireBillingOwner } from "@/lib/billing/tenant-api";
import { subscribe } from "@/lib/billing/subscribe";

const Body = z.object({
  planCode: z.string().min(1).max(64),
  addons: z.array(z.object({ code: z.string().min(1).max(64), quantity: z.number().int().min(0).max(1000) })).max(20).default([]),
});

/** BIL-007/010: choose or change plan → invoice (or a scheduled downgrade). */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireBillingOwner();
    const body = Body.parse(await request.json());
    const result = await subscribe(actor.tenantId, body.planCode, body.addons);
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      tenantId: actor.tenantId,
      action: "billing.subscribe",
      targetType: "BillingSubscription",
      after: { ...body, result },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok(result);
  } catch (err) {
    return handleError(err);
  }
}
