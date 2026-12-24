import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { notifyStationManagersPriceChange } from "@/lib/notifications/price-notifications";
import { proposePrices } from "@/lib/pricing/price-service";
import { notifyPriceApprovers } from "@/lib/pricing/price-events";
import { inTenantTransaction, stationAssetsRepo, tenantScope } from "@/lib/db/repositories";

const SetPriceSchema = z.object({
  productType: z.enum(["PMS", "AGO", "DPK", "LPG"]),
  pricePerLiter: z.coerce.number().positive(),
  effectiveFrom: z.string().transform((v) => new Date(v)).optional(),
  reason: z.string().trim().max(500).optional(),
});

/** The station's price history, newest first. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ params }) => {
    const repo = stationAssetsRepo(tenantScope());
    await repo.requireStation(params.id);
    return repo.prices(params.id);
  },
});

/** PRC-001: set a price through the price service; a big jump (or a proposer without price rights) waits for approval. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_WRITE.key, module: "STATION" },
  body: SetPriceSchema,
  handler: async ({ actor, body, params, meta }) => {
    const stationId = params.id;
    const station = await stationAssetsRepo(tenantScope()).requireStation(stationId);
    const [change] = await inTenantTransaction((scope) =>
      proposePrices(actor, { items: [{ stationId, productType: body.productType, pricePerLiter: body.pricePerLiter }], effectiveFrom: body.effectiveFrom, reason: body.reason }, scope.db),
    );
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
    return { priceChange: change };
  },
});
