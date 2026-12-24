import crypto from "node:crypto";
import { prisma } from "@/lib/db/client";
import { Prisma } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";
import { invalidateTenantAccess } from "./access";
import { EntitlementsSchema } from "./entitlements";
import { koboJson, ZERO } from "./money";
import { changeAddonPrice, recentAddonPriceChanges, recurringPerPeriod, type AddonPriceChangeResult } from "./addon-price";
import { processYusrEvent } from "./process-yusr-event";
import { yusrModeFromEnv } from "@/lib/payments/yusr/webhook";

/**
 * BIL-014 / BIL-004 / CON-002: console billing operations. Call in platform
 * context (requirePlatformActor binds it).
 */
const DAY = 86_400_000;
const TWELVE = BigInt(12);

export async function billingMetrics(now = new Date()) {
  const [byStatus, live, openInvoices, collected, trialsEnding, exceptions] = await Promise.all([
    prisma.billingSubscription.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.billingSubscription.findMany({
      where: { status: { in: ["ACTIVE", "PAST_DUE"] } },
      select: { tenantId: true, planVersion: { select: { priceKobo: true, interval: true } }, items: { select: { addonId: true, quantity: true, addon: { select: { unitPriceKobo: true } } } } },
    }),
    prisma.billingInvoice.aggregate({ where: { status: { in: ["OPEN", "PARTIALLY_PAID"] } }, _count: { _all: true }, _sum: { totalKobo: true, amountPaidKobo: true } }),
    prisma.billingInvoice.aggregate({ where: { status: "PAID", paidAt: { gte: new Date(now.getTime() - 30 * DAY) } }, _sum: { amountPaidKobo: true } }),
    prisma.billingSubscription.count({ where: { status: "TRIALING", trialEndsAt: { lte: new Date(now.getTime() + 7 * DAY) } } }),
    prisma.webhookEvent.count({ where: { OR: [{ processedAt: null, attempts: { gt: 0 } }, { lastError: "needs_review" }] } }),
  ]);
  // MRR: monthly-equivalent recurring price (VAT excluded) of paying subscriptions.
  // Q6: add-ons count at the price each workspace pays now (locked old price during a notice).
  const perPeriod = await recurringPerPeriod(prisma, live, now);
  let mrr = ZERO;
  live.forEach((s, i) => {
    const per = perPeriod[i]!;
    mrr += s.planVersion.interval === "YEAR" ? per / TWELVE : per;
  });
  return {
    subscriptionsByStatus: Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])),
    mrrKobo: koboJson(mrr),
    openInvoices: openInvoices._count._all,
    outstandingKobo: koboJson((openInvoices._sum.totalKobo ?? ZERO) - (openInvoices._sum.amountPaidKobo ?? ZERO)),
    collected30dKobo: koboJson(collected._sum.amountPaidKobo ?? ZERO),
    trialsEndingIn7Days: trialsEnding,
    openExceptions: exceptions,
  };
}

export async function exceptionsQueue(limit = 100) {
  const events = await prisma.webhookEvent.findMany({
    where: { OR: [{ processedAt: null, attempts: { gt: 0 } }, { lastError: "needs_review" }] },
    orderBy: { receivedAt: "desc" },
    take: limit,
  });
  return events.map((e) => {
    const t = (e.payload as { data?: { transaction?: { id?: string; reference?: string; status?: string; amount?: number; amount_received?: number } } })?.data?.transaction;
    return {
      id: e.id,
      provider: e.provider,
      eventId: e.eventId,
      type: e.type,
      receivedAt: e.receivedAt.toISOString(),
      processed: !!e.processedAt,
      attempts: e.attempts,
      lastError: e.lastError,
      transaction: t ? { id: t.id, reference: t.reference, status: t.status, amountKobo: t.amount, amountReceivedKobo: t.amount_received } : null,
    };
  });
}

/** ARCH-005: outbox events that exhausted their retries. */
export async function deadOutboxEvents(limit = 50) {
  const rows = await prisma.outboxEvent.findMany({ where: { status: "DEAD" }, orderBy: { occurredAt: "desc" }, take: limit });
  return rows.map((r) => ({ id: r.id, type: r.type, tenantId: r.tenantId, attempts: r.attempts, lastError: r.lastError, occurredAt: r.occurredAt.toISOString() }));
}

export async function retryWebhookEvent(id: string) {
  const e = await prisma.webhookEvent.findUnique({ where: { id } });
  if (!e) throw new DomainError(404, "not_found", "Event not found.");
  if (e.processedAt) throw new DomainError(409, "already_processed", "This event was already processed.");
  return processYusrEvent(id, yusrModeFromEnv());
}

export async function acknowledgeException(id: string, by: string) {
  const r = await prisma.webhookEvent.updateMany({
    where: { id, lastError: "needs_review" },
    data: { lastError: `reviewed_by:${by}` },
  });
  if (!r.count) throw new DomainError(409, "nothing_to_ack", "This event does not need review.");
}

/** Staff credit adjustment (signed kobo). Reason is mandatory and audited by the route. */
export async function adjustCredit(tenantId: string, amountKobo: bigint, note: string, createdById: string, db: Pick<typeof prisma, "tenantCreditEntry"> = prisma) {
  if (amountKobo === ZERO) throw new DomainError(400, "invalid_amount", "Amount cannot be zero.");
  return db.tenantCreditEntry.create({
    data: { tenantId, type: "ADJUSTMENT", amountKobo, reference: `adj:${crypto.randomUUID()}`, note, createdById },
  });
}

/** Extend a trial or the paid period by N days (goodwill, outage credit). Reactivates if needed. */
export async function extendSubscription(tenantId: string, days: number, now = new Date()) {
  if (!Number.isInteger(days) || days < 1 || days > 366) throw new DomainError(400, "invalid_days", "Extend by 1 to 366 days.");
  const sub = await prisma.billingSubscription.findUnique({ where: { tenantId } });
  if (!sub) throw new DomainError(404, "not_found", "No subscription for this tenant.");
  const add = days * DAY;
  let data: Prisma.BillingSubscriptionUpdateInput;
  if (sub.status === "TRIALING" || sub.status === "TRIAL_EXPIRED") {
    const base = Math.max(now.getTime(), sub.trialEndsAt?.getTime() ?? 0);
    data = { status: "TRIALING", trialEndsAt: new Date(base + add) };
  } else if (sub.status === "CANCELLED") {
    throw new DomainError(409, "cancelled", "Cancelled subscriptions cannot be extended; the owner can resubscribe.");
  } else {
    const base = Math.max(now.getTime(), sub.currentPeriodEnd?.getTime() ?? now.getTime());
    data = { status: "ACTIVE", currentPeriodEnd: new Date(base + add), graceEndsAt: null };
  }
  const updated = await prisma.billingSubscription.update({ where: { id: sub.id }, data });
  invalidateTenantAccess(tenantId);
  return { before: { status: sub.status, trialEndsAt: sub.trialEndsAt, currentPeriodEnd: sub.currentPeriodEnd }, after: { status: updated.status, trialEndsAt: updated.trialEndsAt, currentPeriodEnd: updated.currentPeriodEnd } };
}

export async function catalogueForConsole() {
  const [plans, addons, addonPriceChanges] = await Promise.all([
    prisma.billingPlan.findMany({ orderBy: { sortOrder: "asc" }, include: { versions: { orderBy: { version: "desc" } } } }),
    prisma.billingAddon.findMany({ orderBy: { name: "asc" } }),
    recentAddonPriceChanges(),
  ]);
  return {
    plans: plans.map((p) => ({
      code: p.code,
      name: p.name,
      description: p.description,
      status: p.status,
      sortOrder: p.sortOrder,
      versions: p.versions.map((v) => ({
        id: v.id,
        version: v.version,
        interval: v.interval,
        priceKobo: koboJson(v.priceKobo),
        trialDays: v.trialDays,
        entitlements: v.entitlements,
        status: v.status,
        createdAt: v.createdAt.toISOString(),
      })),
    })),
    addons: addons.map((a) => ({ code: a.code, name: a.name, unitPriceKobo: koboJson(a.unitPriceKobo), entitlementKey: a.entitlementKey, status: a.status })),
    // Q6: add-on price rises and when they reach existing subscribers.
    addonPriceChanges,
  };
}

/** New immutable price version. Activating it archives the previous ACTIVE one (existing subscribers keep theirs). */
export async function createPlanVersion(
  code: string,
  input: { priceKobo: bigint; interval: "MONTH" | "YEAR"; trialDays: number; entitlements: unknown; activate: boolean },
) {
  const ent = EntitlementsSchema.safeParse(input.entitlements);
  if (!ent.success) throw new DomainError(400, "invalid_entitlements", ent.error.issues[0]?.message ?? "Invalid entitlements.");
  if (input.priceKobo < ZERO) throw new DomainError(400, "invalid_price", "Price cannot be negative.");
  return prisma.$transaction(async (tx) => {
    const plan = await tx.billingPlan.findUnique({ where: { code }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
    if (!plan) throw new DomainError(404, "not_found", "Plan not found.");
    if (input.activate) {
      await tx.billingPlanVersion.updateMany({ where: { planId: plan.id, status: "ACTIVE" }, data: { status: "ARCHIVED" } });
    }
    return tx.billingPlanVersion.create({
      data: {
        planId: plan.id,
        version: (plan.versions[0]?.version ?? 0) + 1,
        interval: input.interval,
        priceKobo: input.priceKobo,
        trialDays: input.trialDays,
        entitlements: ent.data,
        status: input.activate ? "ACTIVE" : "DRAFT",
      },
    });
  });
}

export async function setPlanStatus(code: string, status: "DRAFT" | "ACTIVE" | "ARCHIVED") {
  if ((code === "trial" || code === "legacy") && status !== "ACTIVE") {
    throw new DomainError(409, "system_plan", "System plans stay active.");
  }
  return prisma.billingPlan.update({ where: { code }, data: { status } });
}

export async function activateVersion(id: string) {
  return prisma.$transaction(async (tx) => {
    const v = await tx.billingPlanVersion.findUnique({ where: { id } });
    if (!v) throw new DomainError(404, "not_found", "Version not found.");
    await tx.billingPlanVersion.updateMany({ where: { planId: v.planId, status: "ACTIVE", NOT: { id } }, data: { status: "ARCHIVED" } });
    return tx.billingPlanVersion.update({ where: { id }, data: { status: "ACTIVE" } });
  });
}

/**
 * Add-ons are not versioned. Q6: a price rise is announced to current holders
 * and reaches them only after 30 days (lib/billing/addon-price.ts); new
 * subscribers and price cuts take the new price at once.
 */
export async function updateAddon(
  code: string,
  input: { name?: string; unitPriceKobo?: bigint; status?: "DRAFT" | "ACTIVE" | "ARCHIVED" },
  actorId: string | null = null,
): Promise<{ id: string; code: string; status: string; priceChange: AddonPriceChangeResult | null }> {
  if (input.unitPriceKobo !== undefined && input.unitPriceKobo < ZERO) throw new DomainError(400, "invalid_price", "Price cannot be negative.");
  const { unitPriceKobo, ...rest } = input;
  const existing = await prisma.billingAddon.findUnique({ where: { code }, select: { id: true } });
  if (!existing) throw new DomainError(404, "not_found", "Add-on not found.");
  const priceChange = unitPriceKobo === undefined ? null : await changeAddonPrice(existing.id, unitPriceKobo, actorId);
  const a = Object.keys(rest).length
    ? await prisma.billingAddon.update({ where: { code }, data: rest })
    : await prisma.billingAddon.findUniqueOrThrow({ where: { code } });
  return { id: a.id, code: a.code, status: a.status, priceChange };
}

export async function tenantBillingDetail(tenantId: string) {
  const [sub, invoices, attempts, credit] = await Promise.all([
    prisma.billingSubscription.findUnique({ where: { tenantId }, include: { planVersion: { include: { plan: true } }, items: { include: { addon: true } } } }),
    prisma.billingInvoice.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.billingPaymentAttempt.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.tenantCreditEntry.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  return {
    subscription: sub && {
      status: sub.status,
      plan: sub.planVersion.plan.code,
      planVersion: sub.planVersion.version,
      trialEndsAt: sub.trialEndsAt,
      currentPeriodStart: sub.currentPeriodStart,
      currentPeriodEnd: sub.currentPeriodEnd,
      graceEndsAt: sub.graceEndsAt,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      overrides: sub.overrides,
      addons: sub.items.map((i) => ({ code: i.addon.code, quantity: i.quantity })),
    },
    invoices: invoices.map((i) => ({ id: i.id, number: i.number, kind: i.kind, status: i.status, totalKobo: koboJson(i.totalKobo), amountPaidKobo: koboJson(i.amountPaidKobo), periodStart: i.periodStart, periodEnd: i.periodEnd, paidAt: i.paidAt })),
    attempts: attempts.map((a) => ({ reference: a.reference, status: a.status, amountKobo: koboJson(a.amountKobo), amountReceivedKobo: koboJson(a.amountReceivedKobo), providerTxnId: a.providerTxnId, mode: a.mode, createdAt: a.createdAt })),
    creditKobo: koboJson(credit.reduce((a, c) => a + c.amountKobo, ZERO)),
    ledger: credit.map((c) => ({ type: c.type, amountKobo: koboJson(c.amountKobo), reference: c.reference, note: c.note, createdAt: c.createdAt })),
  };
}

/** Months → end date, clamped to the last day of a shorter month (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(from: Date, months: number): Date {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/**
 * Console "gift": put a workspace on a plan for N months at no charge
 * (partners, pilots, goodwill). No invoice is raised for the gifted period;
 * when it ends the normal renewal invoice and dunning apply. Works with or
 * without an existing subscription; a gift on the same plan extends from the
 * current period end.
 */
export async function giftPlan(tenantId: string, planCode: string, months: number, now = new Date()) {
  if (!Number.isInteger(months) || months < 1 || months > 24) throw new DomainError(400, "invalid_months", "Gift 1 to 24 months.");
  const version = await prisma.billingPlanVersion.findFirst({
    where: { plan: { code: planCode, status: "ACTIVE" }, status: "ACTIVE" },
    orderBy: { version: "desc" },
  });
  if (!version || planCode === "trial") throw new DomainError(404, "plan_not_available", "Pick a published plan to gift.");
  const sub = await prisma.billingSubscription.findUnique({ where: { tenantId } });
  const samePlanActive = sub && sub.planVersionId === version.id && sub.status === "ACTIVE" && sub.currentPeriodEnd && sub.currentPeriodEnd > now;
  const start = samePlanActive ? sub!.currentPeriodEnd! : now;
  const end = addMonths(start, months);
  const data = {
    planVersionId: version.id,
    status: "ACTIVE" as const,
    trialEndsAt: null,
    currentPeriodStart: samePlanActive ? sub!.currentPeriodStart : now,
    currentPeriodEnd: end,
    graceEndsAt: null,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    scheduledChange: Prisma.DbNull,
  };
  const updated = sub
    ? await prisma.billingSubscription.update({ where: { id: sub.id }, data })
    : await prisma.billingSubscription.create({ data: { tenantId, ...data } });
  invalidateTenantAccess(tenantId);
  return {
    before: sub ? { status: sub.status, planVersionId: sub.planVersionId, currentPeriodEnd: sub.currentPeriodEnd } : null,
    after: { status: updated.status, plan: planCode, planVersionId: version.id, currentPeriodEnd: updated.currentPeriodEnd },
  };
}

/**
 * Console "grant trial": start a fresh trial of N days (re-engaging a lapsed
 * prospect, a workspace that never had one, or a cancelled one). Refused for
 * a paying workspace — use extend or gift instead.
 */
export async function grantTrial(tenantId: string, days: number, now = new Date()) {
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new DomainError(400, "invalid_days", "Trials are 1 to 90 days.");
  const sub = await prisma.billingSubscription.findUnique({ where: { tenantId } });
  if (sub && (sub.status === "ACTIVE" || sub.status === "PAST_DUE")) {
    throw new DomainError(409, "already_paying", "This workspace is on a paid plan; extend or gift instead.");
  }
  const trial = await prisma.billingPlanVersion.findFirst({ where: { plan: { code: "trial" }, status: "ACTIVE" }, orderBy: { version: "desc" } });
  if (!trial) throw new DomainError(409, "catalogue_missing", "The trial plan is missing; run the billing seed.");
  const trialEndsAt = new Date(now.getTime() + days * DAY);
  const data = {
    planVersionId: trial.id,
    status: "TRIALING" as const,
    trialEndsAt,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    graceEndsAt: null,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
  };
  const updated = sub
    ? await prisma.billingSubscription.update({ where: { id: sub.id }, data })
    : await prisma.billingSubscription.create({ data: { tenantId, ...data } });
  // Keep the legacy tenant trial fields in step (used while self-serve billing is off).
  await prisma.tenant.update({ where: { id: tenantId }, data: { trialStartedAt: now, trialEndsAt } });
  invalidateTenantAccess(tenantId);
  return { before: sub ? { status: sub.status, trialEndsAt: sub.trialEndsAt } : null, after: { status: updated.status, trialEndsAt } };
}
