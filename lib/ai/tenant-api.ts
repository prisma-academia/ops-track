import { withTenantRls } from "@/lib/db/rls";
import { PERMISSIONS, hasPermission, type TenantActor } from "@/lib/auth/permissions";
import { aiGloballyEnabled, tenantAiStatus } from "./gateway";
import { BRIEF_KIND } from "./brief/generate";

/** Who may read the morning brief: the owner, or anyone who can read sales or fleet reports. */
export function canReadBrief(actor: TenantActor): boolean {
  return (
    actor.isOwner ||
    hasPermission(actor, PERMISSIONS.TENANT_SALES_REPORTS_READ.key) ||
    hasPermission(actor, PERMISSIONS.TENANT_FLEET_REPORTS_READ.key)
  );
}

export const MAX_MONTHLY_BUDGET_USD = 100;

export async function aiSettingsView(tenantId: string) {
  const s = await tenantAiStatus(tenantId);
  return {
    available: aiGloballyEnabled(),
    enabled: s.settings?.enabled ?? false,
    consentAt: s.settings?.consentAt?.toISOString() ?? null,
    briefEmail: s.settings?.briefEmail ?? false,
    monthlyBudgetUsd: Number(s.budgetMicros) / 1_000_000,
    spentThisMonthUsd: Math.round(Number(s.spentMicros) / 10_000) / 100,
    maxMonthlyBudgetUsd: MAX_MONTHLY_BUDGET_USD,
    blockedReason: s.reason,
  };
}

export async function latestBrief(tenantId: string) {
  // ARCH-012: RLS pilot context "ai" (no-op unless switched on for the workspace).
  const b = await withTenantRls("ai", (db) =>
    db.aiInsight.findFirst({ where: { tenantId, kind: BRIEF_KIND, audience: "owner" }, orderBy: { forDate: "desc" } }),
  );
  if (!b) return null;
  return { forDate: b.forDate, source: b.source, narrative: b.narrative, createdAt: b.createdAt.toISOString() };
}
