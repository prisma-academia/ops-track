import { prisma } from "@/lib/db/client";
import type { WorkspaceNotice } from "@/lib/tenant/workspace-state";
import { selfServeBillingEnabled, tenantAccess } from "./access";

const BILLING = { href: "/admin/workspace/billing", label: "Billing" };

/**
 * SS-005/BIL-012: the workspace banner for the billing state. `handled`
 * false means self-serve billing is off (or no subscription yet) and the
 * legacy trial banner should be used instead.
 */
export async function billingWorkspaceNotice(tenantId: string, now = new Date()): Promise<{ handled: boolean; notice: WorkspaceNotice | null }> {
  if (!selfServeBillingEnabled()) return { handled: false, notice: null };
  const sub = await prisma.billingSubscription.findUnique({ where: { tenantId }, select: { status: true, trialEndsAt: true } });
  if (!sub) return { handled: false, notice: null };
  if (sub.status === "TRIALING" && sub.trialEndsAt) {
    const daysLeft = Math.ceil((sub.trialEndsAt.getTime() - now.getTime()) / 86_400_000);
    return {
      handled: true,
      notice: { tone: daysLeft <= 5 ? "warning" : "info", title: "Free trial", body: "Choose a plan any time.", endsAt: sub.trialEndsAt.toISOString(), action: { href: BILLING.href, label: "Choose a plan" } },
    };
  }
  const decision = await tenantAccess(tenantId, now);
  if (!decision?.banner) return { handled: true, notice: null };
  return {
    handled: true,
    notice: { tone: decision.banner.tone, title: decision.banner.title, body: decision.banner.body, action: BILLING },
  };
}
