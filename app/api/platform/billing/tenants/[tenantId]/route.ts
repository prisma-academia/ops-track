import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { tenantBillingDetail } from "@/lib/billing/console";
import { tenantCoupons } from "@/lib/billing/coupons";

export const dynamic = "force-dynamic";

export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_READ.key },
  handler: async ({ params }) => {
    const [detail, coupons] = await Promise.all([tenantBillingDetail(params.tenantId), tenantCoupons(params.tenantId)]);
    return { ...detail, coupons };
  },
});
