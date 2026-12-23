import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { WebhookManager } from "@/components/webhooks/webhook-manager";
import { WorkspaceEndpointsSupport } from "@/components/webhooks/workspace-endpoints";

export const dynamic = "force-dynamic";
export const metadata = { title: "Outbound webhooks" };

/** ARCH-014: console webhook endpoints for platform events (billing notices), with the delivery log and replay. */
export default async function ConsoleWebhooksPage() {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_ACTIVITY_READ.key);
  return (
    <div className="space-y-6 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Outbound webhooks</h1>
        <p className="text-sm text-muted-foreground">
          Signed platform events for the team&apos;s own tools. Adding an endpoint, changing its URL or rotating its secret needs a fresh second factor. Every action is recorded in the audit log.
        </p>
      </div>
      <WebhookManager apiBase="/api/platform/webhooks" canWrite={hasPermission(actor, PERMISSIONS.PLATFORM_SETTINGS_WRITE.key)} audience="console" />
      {/* ARCH-014 follow-up: read-only support view of workspace endpoints. */}
      <WorkspaceEndpointsSupport />
    </div>
  );
}
