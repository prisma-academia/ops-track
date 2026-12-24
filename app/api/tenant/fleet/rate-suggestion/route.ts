import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { suggestRate } from "@/lib/fleet/master-data";

/**
 * DM-007: the rate card dispatch should pre-fill for a trip: places matched
 * from the typed names (nothing is created), the lane between them and the
 * rate in force for the transporter and product. Nulls when nothing is set up.
 */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_READ.key, module: "FLEET" },
  query: z.object({
    origin: z.string().trim().max(200).optional(),
    orderId: z.string().max(64).optional(),
    destination: z.string().trim().min(1).max(200),
    transporterId: z.string().max(64).optional(),
    productType: z.enum(["PMS", "AGO", "DPK", "LPG"]).optional(),
  }),
  handler: async ({ actor, query }) => {
    // The order's source depot is the origin when the caller names an order.
    const order = query.orderId ? await prisma.order.findFirst({ where: { id: query.orderId, tenantId: actor.tenantId }, select: { sourceDepot: true, productType: true } }) : null;
    return suggestRate(prisma, {
      tenantId: actor.tenantId,
      origin: query.origin ?? order?.sourceDepot ?? null,
      destination: query.destination,
      transporterId: query.transporterId ?? null,
      productType: query.productType ?? order?.productType ?? null,
    });
  },
});
