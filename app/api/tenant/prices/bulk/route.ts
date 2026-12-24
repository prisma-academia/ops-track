import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { ProductType } from "@/lib/generated/prisma/client";
import { notifyStationManagersPriceChange } from "@/lib/notifications/price-notifications";
import { proposePrices } from "@/lib/pricing/price-service";
import { notifyPriceApprovers } from "@/lib/pricing/price-events";

const BulkPriceSchema = z.object({
  prices: z.object({
    PMS: z.coerce.number().positive().optional(),
    AGO: z.coerce.number().positive().optional(),
    DPK: z.coerce.number().positive().optional(),
    LPG: z.coerce.number().positive().optional(),
  }).refine((data) => Object.keys(data).length > 0, "At least one price must be provided"),
  stationIds: z.array(z.string().uuid()).min(1),
  effectiveFrom: z.string().optional().or(z.literal("")),
  reason: z.string().trim().max(500).optional(),
});

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(PERMISSIONS.TENANT_PRICES_WRITE.key);
    const body = BulkPriceSchema.parse(await request.json());
    const meta = requestMeta(request);

    // Verify all stations belong to tenant
    const stations = await prisma.station.findMany({
      where: {
        id: { in: body.stationIds },
        tenantId: actor.tenantId,
      },
    });

    if (stations.length !== body.stationIds.length) {
      throw new DomainError(400, "invalid_stations", "One or more stations are invalid or do not belong to you.");
    }

    const effectiveDate = body.effectiveFrom ? new Date(body.effectiveFrom) : new Date();

    // PRC-001: one write path. Within the allowed deviation a price admin's change applies now; bigger jumps wait for approval.
    const items = body.stationIds.flatMap((stationId) =>
      Object.entries(body.prices)
        .filter(([, price]) => price !== undefined)
        .map(([productType, price]) => ({ stationId, productType: productType as ProductType, pricePerLiter: price as number })),
    );
    const result = await prisma.$transaction((tx) => proposePrices(actor, { items, effectiveFrom: effectiveDate, reason: body.reason, source: "BULK" }, tx));
    const applied = result.filter((r) => r.status === "APPROVED");
    const pending = result.filter((r) => r.status === "PROPOSED");

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "price_control.bulk_create",
      tenantId: actor.tenantId,
      targetType: "PriceControl",
      targetId: "bulk",
      after: {
        prices: body.prices,
        stationIds: body.stationIds,
        effectiveFrom: effectiveDate,
        count: result.length,
        applied: applied.length,
        pending: pending.length,
      } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    // Notify station managers only about prices that were applied.
    for (const station of stations) {
      const mine = applied.filter((r) => r.stationId === station.id);
      if (!mine.length) continue;
      await notifyStationManagersPriceChange({
        tenantId: actor.tenantId,
        actorId: actor.userId,
        station: { id: station.id, name: station.name },
        prices: Object.fromEntries(mine.map((r) => [r.productType, Number(r.pricePerLiter)])),
        effectiveDate,
      });
    }
    if (pending.length) await notifyPriceApprovers(actor.tenantId, actor.userId, pending.length);
    return ok({ count: result.length, applied: applied.length, pending: pending.length, changes: result });
  } catch (e) {
    return handleError(e);
  }
}
