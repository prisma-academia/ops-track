import { cache } from "react";
import { prisma } from "@/lib/db/client";
import type { TenantActor } from "@/lib/auth/permissions";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { selfServeBillingEnabled } from "@/lib/billing/access";
import { aiGloballyEnabled } from "@/lib/ai/gateway";
import { moduleInPlan, planEntitlements } from "@/lib/tenant/entitlements";
import { moduleStates } from "@/lib/tenant/modules";
import { buildLenses, type NavAccess } from "./nav";
import type { LensNav } from "./lens";

export type WorkspaceAccess = NavAccess & { lenses: LensNav[] };

/**
 * UX-003: what the shell needs to draw the lenses for this person. Two small
 * reads (the person's fleet grants, the tenant's modules and settings) and
 * the plan's entitlements (cached; null when plan rules don't apply);
 * cached per request so the layouts and pages can share it. A module that is
 * switched on but not in the plan is left out of the lenses: its pages answer
 * "not in your plan" (the page guards check the same), and Billing stays in
 * the Workspace lens for the owner to upgrade. Q21: owners also get a locked
 * item per module outside the plan, and a "Turn on" item per module the plan
 * includes but that is off; both open Billing.
 */
export const loadWorkspaceAccess = cache(async (actor: TenantActor): Promise<WorkspaceAccess> => {
  const [user, tenant, plan] = await Promise.all([
    prisma.tenantUser.findFirst({ where: { id: actor.userId, tenantId: actor.tenantId }, select: { fleetPermissions: true } }),
    prisma.tenant.findUnique({
      where: { id: actor.tenantId },
      select: { settingsJson: true, activeModules: true, modules: { where: { status: "ACTIVE" }, select: { module: true } } },
    }),
    planEntitlements(actor.tenantId).catch(() => null),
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
    hasFleet: active.has("FLEET") && moduleInPlan(plan, "FLEET"),
    hasStation: active.has("STATION") && moduleInPlan(plan, "STATION"),
    enabledFeatures: Array.from(new Set([...settings.enabledModules, ...Array.from(active, (m) => m.toLowerCase())])),
    flags: { billing: selfServeBillingEnabled(), ai: aiGloballyEnabled() },
    // Q21 follow-up: only while plan rules apply. With them off (billing off or no
    // subscription) every module is "included", so a station-only workspace would see
    // a permanent "Turn on Fleet" item; the Modules card on Billing still offers it.
    moduleOffers: actor.isOwner && plan
      ? moduleStates({ activeModules: Array.from(active), activeRows: [], planModules: plan?.modules ?? null })
          .filter((m) => m.state !== "on")
          .map((m) => ({ module: m.module, state: m.state === "locked" ? ("locked" as const) : ("available" as const) }))
      : undefined,
  };
  return { ...access, lenses: buildLenses(access) };
});
