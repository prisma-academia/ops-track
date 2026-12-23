import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { correctSalesLogPrice, CorrectPriceSchema } from "@/lib/station/handlers/sales-log-correct-price";

/** Correct the price a sale was recorded at. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_DIPPINGS_WRITE.key, module: "STATION", ownerOnly: true, forbiddenMessage: "Only the workspace owner can correct dipping price." },
  body: CorrectPriceSchema,
  handler: (ctx) => correctSalesLogPrice(ctx),
});
