import Link from "next/link";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { aiSettingsView } from "@/lib/ai/tenant-api";
import { AiSettingsView } from "./ai-settings-view";

export const dynamic = "force-dynamic";

/** AI-002: owner AI settings (data notice, on/off, brief e-mail, monthly cap). */
export default async function AiSettingsPage() {
  const actor = await requireTenantPage();
  const tenant = await prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { name: true, activeModules: true } });
  const backHref = tenant?.activeModules.includes("FLEET") ? "/admin" : "/admin/station";
  const view = actor.isOwner ? await aiSettingsView(actor.tenantId) : null;

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">{tenant?.name}</p>
          <h1 className="text-2xl font-semibold tracking-tight">AI assistant</h1>
        </div>
        <Link href={backHref} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
          Back to workspace
        </Link>
      </div>
      {!view ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">Only the workspace owner can manage AI settings.</p>
      ) : (
        <AiSettingsView initial={view} />
      )}
    </main>
  );
}
