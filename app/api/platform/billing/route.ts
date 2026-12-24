import { yusrModeFromEnv } from "@/lib/payments/yusr/webhook";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { billingMetrics, catalogueForConsole, deadOutboxEvents, exceptionsQueue } from "@/lib/billing/console";
import { selfServeBillingEnabled } from "@/lib/billing/access";

export const dynamic = "force-dynamic";

/** CON-002/BIL-014: billing overview for the console. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_BILLING_READ.key },
  handler: async () => {
    const [metrics, exceptions, catalogue, deadEvents] = await Promise.all([billingMetrics(), exceptionsQueue(), catalogueForConsole(), deadOutboxEvents()]);
    return {
      selfServeEnabled: selfServeBillingEnabled(),
      yusrConfigured: !!process.env.YUSR_SECRET_KEY && !!process.env.YUSR_WEBHOOK_SECRET,
      yusrMode: yusrModeFromEnv() ?? null,
      metrics,
      exceptions,
      catalogue,
      deadEvents,
    };
  },
});
