import { requireTenantPage } from "@/lib/auth/page-guards";
import { PageHeader } from "@/components/shell";
import { EmptyState } from "@/components/ds";
import { WebhookManager } from "@/components/webhooks/webhook-manager";

export const metadata = { title: "Webhooks" };

/** ARCH-014: the workspace's outbound webhooks (owner only): endpoints, signing secrets, delivery log and replay. */
export default async function WebhooksPage() {
  const actor = await requireTenantPage();
  return (
    <div className="space-y-6">
      <div>
        <PageHeader title="Webhooks" />
        <p className="-mt-4 text-sm text-muted-foreground">
          Send signed events to your own systems (ERP, accounting, integrations) when station days, client fills and expenses change. Every change here is recorded in the activity log.
        </p>
      </div>
      {actor.isOwner ? (
        <WebhookManager apiBase="/api/tenant/webhooks" canWrite audience="workspace" />
      ) : (
        <EmptyState title="Only the owner manages webhooks" description="Ask the workspace owner to add or change webhook endpoints." />
      )}
    </div>
  );
}
