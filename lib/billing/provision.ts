import { logger } from "@/lib/logger";
import type { Tx } from "./activation";
import { selfServeBillingEnabled } from "./access";
import { getBillingPolicy } from "./policy";
import { enqueueBillingNotice } from "./comms";

const DAY = 86_400_000;

/** Trial length from the console-managed billing policy (env BILLING_TRIAL_DAYS is the default). */
export async function billingTrialDays(db?: Tx): Promise<number> {
  return (await getBillingPolicy(Date.now(), db)).trialDays;
}

/**
 * SS-002: give a new workspace its BillingSubscription inside the creation
 * transaction (tenant context bound). Self-serve signups always start a trial;
 * staff-created workspaces without a trial are grandfathered on the legacy
 * plan (staff manage them). No-op when self-serve billing is off or the
 * catalogue has not been seeded (logged).
 */
export async function provisionSubscription(
  tx: Tx,
  tenantId: string,
  opts: { trialEndsAt: Date | null; source: "self_serve" | "staff" },
  now = new Date(),
): Promise<{ trialEndsAt: Date | null } | null> {
  if (!selfServeBillingEnabled()) return null;
  const code = opts.trialEndsAt || opts.source === "self_serve" ? "trial" : "legacy";
  const version = await tx.billingPlanVersion.findFirst({
    where: { plan: { code }, status: "ACTIVE" },
    orderBy: { version: "desc" },
  });
  if (!version) {
    logger.warn({ tenantId, code }, "billing_catalogue_missing: run `npm run db:seed`");
    return null;
  }
  const trialEndsAt = code === "trial" ? (opts.trialEndsAt ?? new Date(now.getTime() + (await billingTrialDays(tx)) * DAY)) : null;
  await tx.billingSubscription.create({
    data: { tenantId, planVersionId: version.id, status: code === "trial" ? "TRIALING" : "ACTIVE", trialEndsAt },
  });
  // BIL-013: day-0 welcome, committed with the workspace (todov1/23 §1).
  if (code === "trial") await enqueueBillingNotice(tx, tenantId, "welcome", { date: trialEndsAt }, `welcome:${tenantId}`);
  return { trialEndsAt };
}
