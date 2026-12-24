import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { BillingConsole } from "./billing-console";

export const dynamic = "force-dynamic";

/** BIL-014 / CON-002: billing operations for staff. */
export default async function PlatformBillingPage() {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_BILLING_READ.key);
  return (
    <div className="space-y-6 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
        <p className="text-sm text-muted-foreground">Revenue, payment exceptions, invoices, Yusr payments, prices, coupons and per-workspace adjustments. Every change is audited.</p>
      </div>
      <BillingConsole canWrite={hasPermission(actor, PERMISSIONS.PLATFORM_BILLING_WRITE.key)} />
    </div>
  );
}
