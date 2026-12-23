import Link from "next/link";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { selfServeBillingEnabled } from "@/lib/billing/access";
import { BillingView } from "./billing-view";
import { WorkspaceData } from "./workspace-exit";

export const dynamic = "force-dynamic";

/**
 * SS-006: workspace billing. Lives outside the (fleet)/(station) groups so it
 * works for every module mix and in read-only billing states.
 */
const UPSELL: Record<string, string> = { STATION: "Station", FLEET: "Fleet" };
/** SS-005: the limit prompts link here with the limit that is (nearly) used up. */
const LIMIT_UPSELL: Record<string, string> = { stations: "stations", trucks: "trucks", users: "active users", clients: "active clients" };

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ upsell?: string }> }) {
  const actor = await requireTenantPage();
  const upsellKey = (await searchParams).upsell ?? "";
  const upsell = UPSELL[upsellKey];
  const limitUpsell = LIMIT_UPSELL[upsellKey];
  const tenant = await prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { name: true, slug: true, activeModules: true } });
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
      {upsell ? (
        // TEN-001: the page guard sends staff here when a module is on but not in the plan.
        <p role="status" className="mb-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          Your plan doesn&apos;t include the {upsell} module.{" "}
          {actor.isOwner ? "Choose a plan that includes it below to open it again." : "Ask the workspace owner to upgrade the plan."}
        </p>
      ) : limitUpsell ? (
        <p role="status" className="mb-6 rounded-lg border border-info-border bg-info-soft p-4 text-sm text-info-soft-foreground">
          Need more {limitUpsell}? Pick a bigger plan or add more below.
        </p>
      ) : null}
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
      {/* BIL-011: export and deletion work with or without self-serve billing. */}
      {actor.isOwner && tenant ? (
        <section className="mt-8">
          <WorkspaceData slug={tenant.slug} />
        </section>
      ) : null}
    </main>
  );
}
