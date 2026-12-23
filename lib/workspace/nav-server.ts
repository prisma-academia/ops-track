import { cache } from "react";
import { prisma } from "@/lib/db/client";
import type { TenantActor } from "@/lib/auth/permissions";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { selfServeBillingEnabled } from "@/lib/billing/access";
import { aiGloballyEnabled } from "@/lib/ai/gateway";
import { buildLenses, type NavAccess } from "./nav";
import type { LensNav } from "./lens";

export type WorkspaceAccess = NavAccess & { lenses: LensNav[] };

/**
 * UX-003: what the shell needs to draw the lenses for this person. Two small
 * reads (the person's fleet grants, the tenant's modules and settings);
 * cached per request so the layouts and pages can share it.
 */
export const loadWorkspaceAccess = cache(async (actor: TenantActor): Promise<WorkspaceAccess> => {
  const [user, tenant] = await Promise.all([
    prisma.tenantUser.findUnique({ where: { id: actor.userId }, select: { fleetPermissions: true } }),
    prisma.tenant.findUnique({
      where: { id: actor.tenantId },
      select: { settingsJson: true, activeModules: true, modules: { where: { status: "ACTIVE" }, select: { module: true } } },
    }),
  ]);
  const active = new Set<string>([
    ...(tenant?.activeModules ?? []),
    ...(tenant?.modules.map((m) => m.module as string) ?? []),
  ]);
  const settings = parseTenantSettings(tenant?.settingsJson);
  const access: NavAccess = {
    isOwner: actor.isOwner,
    permissions: actor.permissions,
    fleetPermissions: new Set(user?.fleetPermissions ?? []),
    hasFleet: active.has("FLEET"),
    hasStation: active.has("STATION"),
    enabledFeatures: Array.from(new Set([...settings.enabledModules, ...Array.from(active, (m) => m.toLowerCase())])),
    flags: { billing: selfServeBillingEnabled(), ai: aiGloballyEnabled() },
  };
  return { ...access, lenses: buildLenses(access) };
});
