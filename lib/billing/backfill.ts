/**
 * BIL-003 (part 2): decide the starting BillingSubscription for an existing
 * tenant from the legacy TenantSubscription rows and trial fields. Pure.
 *
 * Fairness rule (D-23): enabling self-serve billing must not cut anyone off
 * retroactively. Grace periods and the trial-expired window start at the
 * moment enforcement begins (`now`), not at historical dates.
 */
export type LegacySub = { id: string; status: "ACTIVE" | "EXPIRED" | "REVOKED"; startDate: Date; endDate: Date };

export type BackfillInput = {
  tenantStatus: "ACTIVE" | "SUSPENDED" | "ARCHIVED" | "PENDING_DELETION";
  trialEndsAt: Date | null;
  legacy: LegacySub[];
};

export type BackfillPlan = {
  planCode: "trial" | "legacy";
  status: "TRIALING" | "TRIAL_EXPIRED" | "ACTIVE" | "PAST_DUE" | "CANCELLED";
  trialEndsAt: Date | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  graceEndsAt: Date | null;
  cancelledAt: Date | null;
  legacySubscriptionId: string | null;
  /** Why, for the dry-run report. */
  rule: string;
};

const DAY = 86_400_000;

export function planBackfill(input: BackfillInput, now: Date, graceDays = 7): BackfillPlan {
  const blank = { trialEndsAt: null, currentPeriodStart: null, currentPeriodEnd: null, graceEndsAt: null, cancelledAt: null, legacySubscriptionId: null };
  if (input.tenantStatus === "ARCHIVED" || input.tenantStatus === "PENDING_DELETION") {
    return { ...blank, planCode: "legacy", status: "CANCELLED", cancelledAt: now, rule: "archived_tenant" };
  }
  const paid = input.legacy.filter((s) => s.status !== "REVOKED").sort((a, b) => b.endDate.getTime() - a.endDate.getTime());
  const latest = paid[0];
  if (latest && latest.endDate > now && latest.status === "ACTIVE") {
    return {
      ...blank,
      planCode: "legacy",
      status: "ACTIVE",
      currentPeriodStart: latest.startDate,
      currentPeriodEnd: latest.endDate,
      legacySubscriptionId: latest.id,
      rule: "active_legacy_deal",
    };
  }
  if (latest) {
    return {
      ...blank,
      planCode: "legacy",
      status: "PAST_DUE",
      currentPeriodStart: latest.startDate,
      currentPeriodEnd: latest.endDate,
      graceEndsAt: new Date(now.getTime() + graceDays * DAY),
      legacySubscriptionId: latest.id,
      rule: "expired_legacy_deal_grace_from_now",
    };
  }
  if (input.trialEndsAt && input.trialEndsAt > now) {
    return { ...blank, planCode: "trial", status: "TRIALING", trialEndsAt: input.trialEndsAt, rule: "in_trial" };
  }
  if (input.trialEndsAt) {
    return { ...blank, planCode: "trial", status: "TRIAL_EXPIRED", trialEndsAt: now, rule: "trial_over_window_from_now" };
  }
  // No trial, no recorded deal: grandfathered until staff decide (console shows these).
  return { ...blank, planCode: "legacy", status: "ACTIVE", rule: "grandfathered_no_records" };
}
