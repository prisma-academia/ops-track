import { prisma } from "@/lib/db/client";
import { outboxHealth } from "./outbox";
import { jobsOverview } from "./jobs";
import { webhookLog, type WebhookFilter } from "./webhooks";
import { globalMaintenance, listFlags } from "./flags";
import { parseTenantSettings } from "@/lib/tenant/settings";

/** CON-011: everything the console Operations page shows, in one read. Platform context. */
export async function operationsOverview(opts: { webhookFilter?: WebhookFilter; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const [outbox, jobs, webhooks, flags, maintenanceMessage, tenantsInMaintenance] = await Promise.all([
    outboxHealth(now),
    jobsOverview(now),
    webhookLog({ filter: opts.webhookFilter ?? "all" }),
    listFlags(),
    globalMaintenance(),
    // Per-workspace maintenance is a tenant setting (TEN-001), changed on the tenant page.
    prisma.tenant.findMany({
      where: { settingsJson: { path: ["maintenanceMode"], equals: true } },
      select: { id: true, name: true, slug: true, settingsJson: true },
      orderBy: { name: "asc" },
      take: 100,
    }),
  ]);
  return {
    generatedAt: now.toISOString(),
    outbox,
    jobs,
    webhooks,
    flags,
    maintenance: {
      global: maintenanceMessage,
      tenants: tenantsInMaintenance.map((t) => ({ id: t.id, name: t.name, slug: t.slug, message: parseTenantSettings(t.settingsJson).maintenanceMessage })),
    },
  };
}
