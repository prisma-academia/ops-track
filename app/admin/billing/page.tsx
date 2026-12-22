import Link from "next/link";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { selfServeBillingEnabled } from "@/lib/billing/access";
import { BillingView } from "./billing-view";

export const dynamic = "force-dynamic";

/**
 * SS-006: workspace billing. Lives outside the (fleet)/(station) groups so it
 * works for every module mix and in read-only billing states.
 */
export default async function BillingPage() {
  const actor = await requireTenantPage();
  const tenant = await prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { name: true, activeModules: true } });
  const backHref = tenant?.activeModules.includes("FLEET") ? "/admin" : "/admin/station";

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">{tenant?.name}</p>
          <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
        </div>
        <Link href={backHref} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
          Back to workspace
        </Link>
      </div>
      {!selfServeBillingEnabled() ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">
          Your subscription is managed by the OpsTrack team. Contact support to change your plan.
        </p>
      ) : !actor.isOwner ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">
          Only the workspace owner can see and manage billing.
        </p>
      ) : (
        <BillingView />
      )}
    </main>
  );
}
