import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { emailBrandFromTenant } from "@/lib/email/branding";
import { urls } from "@/lib/hosts";
import { sendOpsAlert } from "@/lib/ops/alerts";
import { notifyInApp } from "@/lib/notifications/in-app";

/**
 * ARCH-014 follow-up: tell someone when an endpoint is disabled automatically
 * (410 Gone, or too many failures in a row). A workspace endpoint notifies the
 * workspace's active owners (in-app and e-mail, with a link to the Webhooks
 * screen); a console endpoint raises a P3 ops alert. Best effort: a failed
 * notice is logged and never undoes the disable. The receiver URL is shown
 * by host only, so no path tokens leak into inboxes or the alert channel.
 */
export const WEBHOOKS_SCREEN = "/admin/workspace/webhooks";

export function endpointLabel(e: { url: string; description: string | null }): string {
  let host = "the endpoint";
  try {
    host = new URL(e.url).host;
  } catch {
    /* stored URLs are validated; keep the fallback */
  }
  return e.description?.trim() ? `${e.description.trim()} (${host})` : host;
}

export async function notifyEndpointDisabled(
  e: { id: string; tenantId: string | null; url: string; description: string | null },
  reason: string,
): Promise<void> {
  const label = endpointLabel(e);
  const title = `Webhook endpoint disabled: ${label}`;
  const body = `OpsTrack stopped sending events to ${label}. ${reason} Events are not queued for it while it is disabled. Fix the receiver, then resume the endpoint and replay any failed deliveries from the Webhooks screen.`;
  try {
    if (!e.tenantId) {
      await sendOpsAlert({ title: "Console webhook endpoint disabled", message: `Endpoint ${e.id} (${label}) was disabled automatically. ${reason}`, priority: "P3", tags: ["webhooks"] });
      return;
    }
    const tenant = await prisma.tenant.findUnique({ where: { id: e.tenantId }, select: { slug: true, name: true, settingsJson: true, activeModules: true } });
    if (!tenant) return;
    const owners = await prisma.tenantUser.findMany({
      where: { tenantId: e.tenantId, isOwner: true, status: "ACTIVE" },
      select: { id: true, email: true, firstName: true, lastName: true },
    });
    if (!owners.length) return;
    const appModule = tenant.activeModules.includes("STATION") || !tenant.activeModules.includes("FLEET") ? "STATION" : "FLEET";
    await notifyInApp({ tenantId: e.tenantId, module: appModule, title, body, userIds: owners.map((o) => o.id) });
    const brand = emailBrandFromTenant(tenant);
    const url = urls.tenant(tenant.slug, WEBHOOKS_SCREEN);
    for (const o of owners) {
      try {
        await sendEmail({
          to: o.email,
          subject: title,
          html: notificationEmail({
            name: [o.firstName, o.lastName].filter(Boolean).join(" ") || o.email,
            title,
            body,
            moduleLabel: "Workspace",
            brand,
            action: { label: "Open Webhooks", url },
          }),
          text: `${body}\n\n${url}`,
        });
      } catch (err) {
        logger.warn({ err, endpointId: e.id }, "webhook_disabled_email_failed");
      }
    }
  } catch (err) {
    logger.error({ err, endpointId: e.id }, "webhook_disabled_notice_failed");
  }
}
