import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { defineRoute } from "@/lib/api/define-route";
import { parsePagination, buildPageMeta } from "@/lib/api/pagination";
import { listManualSubscriptions, recordManualSubscription } from "@/lib/platform/staff-admin";

const CreateBody = z.object({
  tenantId:    z.string().min(1),
  amount:      z.number().positive(),
  currency:    z.string().length(3).default("NGN"),
  description: z.string().max(500).optional(),
  receiptRef:  z.string().max(200).optional(),
  startDate:   z.string().datetime(),
  endDate:     z.string().datetime(),
});

export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async ({ request }) => {
    const url = new URL(request.url);
    const { cursor, take } = parsePagination(url.searchParams);
    const rows = await listManualSubscriptions({ tenantId: url.searchParams.get("tenantId"), cursor, take });
    return ok(rows, buildPageMeta(rows, take));
  },
});

export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: CreateBody,
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const subscription = await recordManualSubscription({ ...body, startDate: new Date(body.startDate), endDate: new Date(body.endDate), recordedById: actor.userId });
    await audit({
      actorType: "PLATFORM_USER", actorId: actor.userId,
      action: "tenant.subscription.create", tenantId: body.tenantId,
      targetType: "TenantSubscription", targetId: subscription.id,
      after: { amount: body.amount, currency: body.currency, startDate: body.startDate, endDate: body.endDate },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return { subscription };
  },
});
