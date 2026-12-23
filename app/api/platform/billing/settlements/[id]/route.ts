import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { settlementDetail } from "@/lib/billing/settlements";

/** BIL-015: one settlement statement, line by line, with the payment, invoice and workspace each line matched. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_READ.key },
  handler: async ({ params }) => settlementDetail(params.id),
});
