import { z } from "zod";
import { prisma } from "@/lib/db/client";
import type { Prisma, WebhookDeliveryStatus } from "@/lib/generated/prisma/client";

/**
 * ARCH-014 follow-up: read-only support view of workspace endpoints for console
 * staff. Platform context (crosses tenants). Never returns secrets or delivery
 * bodies: only the endpoint's URL, events, status and health, plus the last
 * failure, so support can tell a customer why their events stopped.
 */
export const SupportEndpointQuery = z.object({
  tenantId: z.string().max(64).optional(),
  /** "attention" = disabled, or failures in a row. */
  status: z.enum(["ACTIVE", "PAUSED", "DISABLED", "attention"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export async function listWorkspaceEndpointsForSupport(q: z.infer<typeof SupportEndpointQuery>) {
  const where: Prisma.WebhookEndpointWhereInput = {
    tenantId: q.tenantId ? q.tenantId : { not: null },
    ...(q.status === "attention"
      ? { OR: [{ status: "DISABLED" }, { consecutiveFailures: { gt: 0 } }] }
      : q.status
        ? { status: q.status }
        : {}),
  };
  const endpoints = await prisma.webhookEndpoint.findMany({
    where,
    orderBy: [{ consecutiveFailures: "desc" }, { updatedAt: "desc" }],
    take: q.limit ?? 100,
    select: {
      id: true,
      tenantId: true,
      url: true,
      description: true,
      events: true,
      status: true,
      consecutiveFailures: true,
      disabledReason: true,
      lastDeliveryAt: true,
      lastSuccessAt: true,
      createdAt: true,
      tenant: { select: { name: true, slug: true } },
    },
  });
  if (!endpoints.length) return { endpoints: [] };
  const ids = endpoints.map((e) => e.id);
  const since = new Date(Date.now() - 7 * 86_400_000);
  const [counts, lastFailures] = await Promise.all([
    prisma.webhookDelivery.groupBy({ by: ["endpointId", "status"], where: { endpointId: { in: ids }, createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.webhookDelivery.findMany({
      where: { endpointId: { in: ids }, status: { in: ["FAILED", "PENDING"] }, attempts: { gt: 0 } },
      orderBy: { updatedAt: "desc" },
      distinct: ["endpointId"],
      select: { endpointId: true, eventType: true, lastStatusCode: true, lastError: true, updatedAt: true },
    }),
  ]);
  const failureBy = new Map(lastFailures.map((f) => [f.endpointId, f]));
  return {
    endpoints: endpoints.map(({ tenant, ...e }) => {
      const mine = counts.filter((c) => c.endpointId === e.id);
      const n = (s: WebhookDeliveryStatus) => mine.find((c) => c.status === s)?._count._all ?? 0;
      const f = failureBy.get(e.id);
      return {
        ...e,
        tenantName: tenant?.name ?? null,
        tenantSlug: tenant?.slug ?? null,
        last7Days: { pending: n("PENDING"), delivered: n("DELIVERED"), failed: n("FAILED") },
        lastFailure: f ? { eventType: f.eventType, statusCode: f.lastStatusCode, error: f.lastError, at: f.updatedAt } : null,
      };
    }),
  };
}
