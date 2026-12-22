import { ok } from "@/lib/api/respond";
import { yusrModeFromEnv } from "@/lib/payments/yusr/webhook";
import { handleError } from "@/lib/api/errors";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { billingMetrics, catalogueForConsole, deadOutboxEvents, exceptionsQueue } from "@/lib/billing/console";
import { selfServeBillingEnabled } from "@/lib/billing/access";

export const dynamic = "force-dynamic";

/** CON-002/BIL-014: billing overview for the console. */
export async function GET() {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_READ.key);
    const [metrics, exceptions, catalogue, deadEvents] = await Promise.all([billingMetrics(), exceptionsQueue(), catalogueForConsole(), deadOutboxEvents()]);
    return ok({
      selfServeEnabled: selfServeBillingEnabled(),
      yusrConfigured: !!process.env.YUSR_SECRET_KEY && !!process.env.YUSR_WEBHOOK_SECRET,
      yusrMode: yusrModeFromEnv() ?? null,
      metrics,
      exceptions,
      catalogue,
      deadEvents,
    });
  } catch (err) {
    return handleError(err);
  }
}
