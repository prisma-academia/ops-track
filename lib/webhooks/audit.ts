import { audit } from "@/lib/auth/audit";
import type { PlatformActor, TenantActor } from "@/lib/auth/permissions";

/** ARCH-014: webhook endpoint changes, test pings and replays land in the audit log (secrets never do). */
export async function auditWebhook(
  actor: TenantActor | PlatformActor,
  meta: { ip: string | null; userAgent: string | null },
  action: string,
  target: { type: "WebhookEndpoint" | "WebhookDelivery"; id: string },
  change: { before?: unknown; after?: unknown } = {},
) {
  await audit({
    actorType: actor.kind === "tenant" ? "TENANT_USER" : "PLATFORM_USER",
    actorId: actor.userId,
    tenantId: actor.kind === "tenant" ? actor.tenantId : null,
    action,
    targetType: target.type,
    targetId: target.id,
    before: change.before === undefined ? undefined : JSON.parse(JSON.stringify(change.before)),
    after: change.after === undefined ? undefined : JSON.parse(JSON.stringify(change.after)),
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
}
