import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { invoiceDetail } from "@/lib/billing/console-invoices";

export const dynamic = "force-dynamic";

/** CON-004: one invoice with its lines and Yusr payment attempts. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_READ.key },
  handler: async ({ params }) => invoiceDetail(params.id),
});
