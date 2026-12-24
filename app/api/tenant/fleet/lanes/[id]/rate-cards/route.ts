import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { fleetNetworkRepo, inTenantTransaction, tenantScope } from "@/lib/db/repositories";
import { rateFor } from "@/lib/fleet/master-data";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

/** DM-007: the rate in force on this lane for a transporter and product (what dispatch should offer). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_READ.key, module: "FLEET" },
  query: z.object({ transporterId: z.string().optional(), productType: z.enum(["PMS", "AGO", "DPK", "LPG"]).optional(), on: day.optional() }),
  handler: async ({ params, query }) => {
    const scope = tenantScope();
    const card = await rateFor(scope.db, { tenantId: scope.tenantId, laneId: params.id, transporterId: query.transporterId, productType: query.productType, at: query.on ? new Date(`${query.on}T00:00:00Z`) : undefined });
    return { rate: card ? { id: card.id, ratePerLiter: card.ratePerLiter, transporterId: card.transporterId, productType: card.productType, effectiveFrom: card.effectiveFrom } : null };
  },
});

/** DM-007: add a rate card. A new card for the same transporter and product closes the one before it. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_SETTINGS_WRITE.key, module: "FLEET" },
  body: z.object({ transporterId: z.string().nullish(), productType: z.enum(["PMS", "AGO", "DPK", "LPG"]).nullish(), ratePerLiter: z.coerce.number().positive().max(10_000), effectiveFrom: day }),
  status: 201,
  handler: async ({ actor, params, body, meta }) => {
    const from = new Date(`${body.effectiveFrom}T00:00:00Z`);
    const key = { transporterId: body.transporterId ?? null, productType: body.productType ?? null };
    const card = await inTenantTransaction(async (scope) => {
      const repo = fleetNetworkRepo(scope);
      const lane = await repo.requireLane(params.id);
      if (key.transporterId) await repo.requireTransporter(key.transporterId);
      const prev = await repo.openRateCard(lane.id, key);
      if (prev && prev.effectiveFrom >= from) throw new DomainError(409, "rate_card_overlap", "A newer rate already starts on or after that date.");
      if (prev) await repo.closeRateCard(prev.id, new Date(from.getTime() - 86_400_000));
      return repo.createRateCard({ laneId: lane.id, ...key, ratePerLiter: body.ratePerLiter, effectiveFrom: from, createdById: actor.userId });
    });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "rate_card.create", targetType: "RateCard", targetId: card.id, after: { laneId: card.laneId, ratePerLiter: card.ratePerLiter.toString(), effectiveFrom: body.effectiveFrom }, ip: meta.ip, userAgent: meta.userAgent });
    return { card };
  },
});
