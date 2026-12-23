import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { priceMarginImpact } from "@/lib/pricing/margin-impact";

/** PRC-003 (US-6.3): a station's price periods with litres, margin and change against the previous price, plus simulator inputs. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_PRICES_READ.key, module: "STATION" },
  handler: async ({ actor, params }) => priceMarginImpact(actor.tenantId, params.id),
});
