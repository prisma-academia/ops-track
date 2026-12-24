/**
 * BIL-012: subscription lifecycle (todov1/23 §1, L1 v2). Pure: no I/O, the
 * clock is passed in. Tenant-level states (LOCKED, PENDING_DELETION) stay on
 * Tenant.status; this machine covers the billing states only.
 */
export type SubStatus = "TRIALING" | "TRIAL_EXPIRED" | "ACTIVE" | "PAST_DUE" | "SUSPENDED" | "CANCELLED";

export type BillingConfig = {
  graceDays: number;
  /** TRIAL_EXPIRED → CANCELLED after this many days unpaid. */
  trialExpiredCancelDays: number;
  /** SUSPENDED → CANCELLED after this many days. */
  suspendedCancelDays: number;
  /** SUSPENDED tenants may keep capturing field data this long (never block a forecourt). */
  captureGraceHours: number;
};

export const DEFAULT_BILLING_CONFIG: BillingConfig = {
  graceDays: 7,
  trialExpiredCancelDays: 30,
  suspendedCancelDays: 60,
  captureGraceHours: 48,
};

export function billingConfigFromEnv(env: Record<string, string | undefined> = process.env): BillingConfig {
  const n = (v: string | undefined, d: number) => (v && /^\d+$/.test(v) ? Number(v) : d);
  return {
    graceDays: n(env.BILLING_GRACE_DAYS, DEFAULT_BILLING_CONFIG.graceDays),
    trialExpiredCancelDays: n(env.BILLING_TRIAL_EXPIRED_CANCEL_DAYS, DEFAULT_BILLING_CONFIG.trialExpiredCancelDays),
    suspendedCancelDays: n(env.BILLING_SUSPENDED_CANCEL_DAYS, DEFAULT_BILLING_CONFIG.suspendedCancelDays),
    captureGraceHours: n(env.BILLING_CAPTURE_GRACE_HOURS, DEFAULT_BILLING_CONFIG.captureGraceHours),
  };
}

const DAY = 86_400_000;

export type SubSnapshot = {
  status: SubStatus;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  graceEndsAt: Date | null;
  cancelAtPeriodEnd: boolean;
};

export type TickResult = { status: SubStatus; graceEndsAt?: Date | null; cancelledAt?: Date; reason: string } | null;

/** Time-driven transition due at `now`, or null. Apply repeatedly until null. */
export function tick(s: SubSnapshot, now: Date, cfg: BillingConfig = DEFAULT_BILLING_CONFIG): TickResult {
  const t = now.getTime();
  switch (s.status) {
    case "TRIALING":
      if (s.trialEndsAt && s.trialEndsAt.getTime() <= t) return { status: "TRIAL_EXPIRED", reason: "trial_ended" };
      return null;
    case "TRIAL_EXPIRED":
      if (s.trialEndsAt && s.trialEndsAt.getTime() + cfg.trialExpiredCancelDays * DAY <= t) {
        return { status: "CANCELLED", cancelledAt: now, reason: "trial_expired_unpaid" };
      }
      return null;
    case "ACTIVE":
      if (s.currentPeriodEnd && s.currentPeriodEnd.getTime() <= t) {
        if (s.cancelAtPeriodEnd) return { status: "CANCELLED", cancelledAt: now, reason: "cancelled_at_period_end" };
        return {
          status: "PAST_DUE",
          graceEndsAt: new Date(s.currentPeriodEnd.getTime() + cfg.graceDays * DAY),
          reason: "renewal_unpaid",
        };
      }
      return null;
    case "PAST_DUE": {
      const grace = s.graceEndsAt ?? (s.currentPeriodEnd ? new Date(s.currentPeriodEnd.getTime() + cfg.graceDays * DAY) : null);
      if (grace && grace.getTime() <= t) return { status: "SUSPENDED", graceEndsAt: grace, reason: "grace_over" };
      return null;
    }
    case "SUSPENDED":
      // graceEndsAt doubles as "suspended since".
      if (s.graceEndsAt && s.graceEndsAt.getTime() + cfg.suspendedCancelDays * DAY <= t) {
        return { status: "CANCELLED", cancelledAt: now, reason: "suspended_too_long" };
      }
      return null;
    case "CANCELLED":
      return null;
  }
}

/** Event-driven transitions (payments, owner actions). */
export type SubEvent = "INVOICE_PAID" | "OWNER_CANCEL" | "OWNER_UNDO_CANCEL" | "RESUBSCRIBE";

const EVENT_TABLE: Record<SubEvent, Partial<Record<SubStatus, SubStatus>>> = {
  INVOICE_PAID: { TRIALING: "ACTIVE", TRIAL_EXPIRED: "ACTIVE", ACTIVE: "ACTIVE", PAST_DUE: "ACTIVE", SUSPENDED: "ACTIVE", CANCELLED: "ACTIVE" },
  // Cancellation is effective at period end; the status stays until tick().
  OWNER_CANCEL: { TRIALING: "CANCELLED", TRIAL_EXPIRED: "CANCELLED", ACTIVE: "ACTIVE", PAST_DUE: "CANCELLED", SUSPENDED: "CANCELLED" },
  OWNER_UNDO_CANCEL: { ACTIVE: "ACTIVE" },
  RESUBSCRIBE: { CANCELLED: "TRIAL_EXPIRED" },
};

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: SubStatus,
    readonly event: SubEvent,
  ) {
    super(`Cannot ${event} from ${from}`);
    this.name = "InvalidTransitionError";
  }
}

export function transition(from: SubStatus, event: SubEvent): SubStatus {
  const to = EVENT_TABLE[event][from];
  if (!to) throw new InvalidTransitionError(from, event);
  return to;
}

export type Access = "full" | "read_only" | "billing_only";

export type AccessDecision = {
  access: Access;
  /** Until when field capture stays writable (SUSPENDED only). */
  captureUntil?: Date;
  banner?: { tone: "info" | "warning" | "danger"; title: string; body: string };
};

export function accessFor(s: SubSnapshot, now: Date, cfg: BillingConfig = DEFAULT_BILLING_CONFIG): AccessDecision {
  switch (s.status) {
    case "TRIALING":
    case "ACTIVE":
      return { access: "full" };
    case "PAST_DUE":
      return {
        access: "full",
        banner: {
          tone: "warning",
          title: "Payment overdue",
          body: s.graceEndsAt
            ? `Pay the renewal invoice before ${s.graceEndsAt.toDateString()} to avoid read-only mode.`
            : "Pay the renewal invoice to avoid read-only mode.",
        },
      };
    case "TRIAL_EXPIRED":
      return {
        access: "read_only",
        banner: { tone: "danger", title: "Trial ended", body: "Your data is safe. Choose a plan to keep working." },
      };
    case "SUSPENDED": {
      const since = s.graceEndsAt ?? now;
      const captureUntil = new Date(since.getTime() + cfg.captureGraceHours * 3_600_000);
      return {
        access: "read_only",
        captureUntil: captureUntil > now ? captureUntil : undefined,
        banner: { tone: "danger", title: "Workspace suspended", body: "The renewal is unpaid. Pay the open invoice to restore full access." },
      };
    }
    case "CANCELLED":
      return {
        access: "billing_only",
        banner: { tone: "danger", title: "Subscription cancelled", body: "Resubscribe or export your data from Billing." },
      };
  }
}
