import { requireTenantPage } from "@/lib/auth/page-guards";
import { aiSettingsView } from "@/lib/ai/tenant-api";
import { PageHeader } from "@/components/shell";
import { AiSettingsView } from "./ai-settings-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI assistant" };

/**
 * AI-002: owner AI settings (data notice, on/off, brief e-mail, monthly cap).
 * UX-003: lives in the shared (workspace) shell, for every module mix.
 */
export default async function AiSettingsPage() {
  const actor = await requireTenantPage();
  const view = actor.isOwner ? await aiSettingsView(actor.tenantId) : null;

  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageHeader title="AI assistant" />
      {!view ? (
        <p className="rounded-lg border p-6 text-sm text-muted-foreground">Only the workspace owner can manage AI settings.</p>
      ) : (
        <AiSettingsView initial={view} />
      )}
    </div>
  );
}
