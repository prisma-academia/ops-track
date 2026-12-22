import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { notifyStationManagersPriceChange } from "@/lib/notifications/price-notifications";
import { proposePrices } from "@/lib/pricing/price-service";
import { notifyPriceApprovers } from "@/lib/pricing/price-events";

const SetPriceSchema = z.object({
  productType: z.enum(["PMS", "AGO", "DPK", "LPG"]),
  pricePerLiter: z.coerce.number().positive(),
  effectiveFrom: z.string().transform((v) => new Date(v)).optional(),
  reason: z.string().trim().max(500).optional(),
});

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: stationId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_STATIONS_READ.key, "STATION");

    const station = await prisma.station.findUnique({ where: { id: stationId } });
    if (!station || station.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "Station not found.");
    }

    const prices = await prisma.priceControl.findMany({
      where: { stationId, tenantId: actor.tenantId },
      orderBy: { effectiveFrom: "desc" },
    });

    return ok(prices);
  } catch (e) {
    return handleError(e);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireCsrf(request);
    const { id: stationId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_STATIONS_WRITE.key, "STATION");
    const body = SetPriceSchema.parse(await request.json());
    const meta = requestMeta(request);

    const station = await prisma.station.findUnique({ where: { id: stationId } });
    if (!station || station.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "Station not found.");
    }

    // PRC-001: through the price service; a big jump (or a proposer without price rights) waits for approval.
    const [change] = await prisma.$transaction((tx) => proposePrices(actor, { items: [{ stationId, productType: body.productType, pricePerLiter: body.pricePerLiter }], effectiveFrom: body.effectiveFrom, reason: body.reason }, tx));

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: change.status === "APPROVED" ? "price_control.create" : "price_change.propose",
      tenantId: actor.tenantId,
      targetType: "PriceChange",
      targetId: change.id,
      after: {
        productType: change.productType,
        pricePerLiter: change.pricePerLiter,
        effectiveFrom: change.effectiveFrom,
        status: change.status,
        deviationPct: change.deviationPct,
      } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    if (change.status === "APPROVED") {
      await notifyStationManagersPriceChange({
        tenantId: actor.tenantId,
        actorId: actor.userId,
        station: { id: station.id, name: station.name },
        prices: { [body.productType]: body.pricePerLiter },
        effectiveDate: change.effectiveFrom,
      });
    } else {
      await notifyPriceApprovers(actor.tenantId, actor.userId, 1);
    }
    return ok({ priceChange: change });
  } catch (e) {
    return handleError(e);
  }
}
