import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { usageFor } from "@/lib/billing/limits";
import { resolveEntitlements } from "@/lib/tenant/entitlements";

/**
 * TEN-001: what this workspace may do (modules, limits with usage, plan
 * features, platform switches, billing access), for hiding or upselling in
 * the web app and the mobile app. Any signed-in staff member may read it.
 */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  handler: async ({ actor }) => {
    const e = await resolveEntitlements(actor.tenantId);
    if (!e) throw new DomainError(404, "not_found", "Workspace not found.");
    const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    const [stations, trucks, users, clients, aiCredits] = await Promise.all([
      usageFor(actor.tenantId, "stations"),
      usageFor(actor.tenantId, "trucks"),
      usageFor(actor.tenantId, "users"),
      usageFor(actor.tenantId, "clients"),
      e.limits.aiCredits === null ? Promise.resolve(null) : prisma.aiInteraction.count({ where: { tenantId: actor.tenantId, ok: true, createdAt: { gte: monthStart } } }),
    ]);
    return { ...e, usage: { stations, trucks, users, clients, aiCredits } };
  },
});
