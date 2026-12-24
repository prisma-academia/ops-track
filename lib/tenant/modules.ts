import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { moduleInPlan, planEntitlements, type Module } from "./entitlements";
import { invalidateTenant } from "./gate-cache";

/**
 * Q21 (owner decision 2026-12-24): owners switch on the modules their plan
 * includes themselves, from Billing (and the Settings card). A module outside
 * the plan stays locked and points to Billing. Turning a module off is still
 * a support action (console toggle_module): it hides live data from the team.
 *
 * With plan rules off (self-serve billing off, or no subscription) every
 * module counts as included, the same rule the guards use (TEN-001).
 */
export const WORKSPACE_MODULES: readonly Module[] = ["STATION", "FLEET"];

export const MODULE_LABELS: Record<Module, string> = { STATION: "Station", FLEET: "Fleet" };

export type ModuleState = "on" | "available" | "locked";

export type WorkspaceModuleView = { module: Module; label: string; state: ModuleState; inPlan: boolean; switchedOn: boolean };

/** Pure: the state of each module. `on` = switched on and in the plan; on but not in the plan reads as locked. */
export function moduleStates(input: { activeModules: readonly string[]; activeRows: readonly string[]; planModules: readonly Module[] | null }): WorkspaceModuleView[] {
  const switchedOn = new Set([...input.activeModules, ...input.activeRows]);
  return WORKSPACE_MODULES.map((module) => {
    const inPlan = !input.planModules || input.planModules.includes(module);
    const isOn = switchedOn.has(module);
    const state: ModuleState = !inPlan ? "locked" : isOn ? "on" : "available";
    return { module, label: MODULE_LABELS[module], state, inPlan, switchedOn: isOn };
  });
}

export async function workspaceModules(tenantId: string): Promise<WorkspaceModuleView[]> {
  const [tenant, plan] = await Promise.all([
    prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { activeModules: true, modules: { where: { status: "ACTIVE" }, select: { module: true } } },
    }),
    planEntitlements(tenantId),
  ]);
  if (!tenant) throw new DomainError(404, "not_found", "Workspace not found.");
  return moduleStates({ activeModules: tenant.activeModules, activeRows: tenant.modules.map((m) => m.module), planModules: plan?.modules ?? null });
}

/**
 * Owner switches on a module the plan includes. Idempotent: switching on a
 * module that is already on returns `changed: false`. Same writes as the
 * console toggle (Tenant.activeModules and the TenantModule row).
 */
export async function enableWorkspaceModule(tenantId: string, module: Module): Promise<{ changed: boolean; before: string[]; after: string[] }> {
  if (!WORKSPACE_MODULES.includes(module)) throw new DomainError(400, "invalid_module", "Unknown module.");
  if (!moduleInPlan(await planEntitlements(tenantId), module)) {
    throw new DomainError(402, "module_not_in_plan", `Your plan doesn't include the ${MODULE_LABELS[module]} module. Choose a plan that includes it in Billing.`);
  }
  const out = await prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { activeModules: true } });
    if (!tenant) throw new DomainError(404, "not_found", "Workspace not found.");
    const before = [...tenant.activeModules];
    const row = await tx.tenantModule.findUnique({ where: { tenantId_module: { tenantId, module } }, select: { status: true } });
    if (before.includes(module) && row?.status === "ACTIVE") return { changed: false, before, after: before };
    const after = Array.from(new Set([...before, module]));
    await tx.tenant.update({ where: { id: tenantId }, data: { activeModules: after } });
    await tx.tenantModule.upsert({
      where: { tenantId_module: { tenantId, module } },
      create: { tenantId, module, status: "ACTIVE" },
      update: { status: "ACTIVE", enabledAt: new Date() },
    });
    return { changed: true, before, after };
  });
  if (out.changed) await invalidateTenant(tenantId);
  return out;
}
