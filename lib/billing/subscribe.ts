import { prisma } from "@/lib/db/client";
import { Prisma } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";
import { invalidateTenantAccess } from "./access";
import type { ItemSet } from "./activation";
import { addInterval, prorate, type LineInput } from "./invoice-builder";
import { issueInvoiceTx, voidOpenUnpaidInvoices } from "./invoices";
import { transition, type SubStatus } from "./lifecycle";
import { enqueueBillingNotice } from "./comms";
import { addonUnitPrices } from "./addon-price";

/**
 * BIL-007/BIL-010: choosing or changing a plan. Plans change only when the
 * invoice is paid (applyPaidInvoice). Upgrades mid-period → prorated invoice
 * now; downgrades and interval changes → scheduled for the renewal.
 * Add-on prices are per plan interval.
 */
export const SYSTEM_PLAN_CODES = new Set(["trial", "legacy"]);
const DAY = 86_400_000;

export type AddonChoice = { code: string; quantity: number };

async function purchasable(planCode: string, addonChoices: AddonChoice[]) {
  if (SYSTEM_PLAN_CODES.has(planCode)) throw new DomainError(404, "plan_not_available", "That plan is not available.");
  const plan = await prisma.billingPlan.findUnique({
    where: { code: planCode },
    include: { versions: { where: { status: "ACTIVE" }, orderBy: { version: "desc" }, take: 1 } },
  });
  const version = plan?.status === "ACTIVE" ? plan.versions[0] : undefined;
  if (!plan || !version) throw new DomainError(404, "plan_not_available", "That plan is not available.");
  const wanted = addonChoices.filter((a) => a.quantity > 0);
  const addons = wanted.length
    ? await prisma.billingAddon.findMany({ where: { code: { in: wanted.map((a) => a.code) }, status: "ACTIVE" } })
    : [];
  if (addons.length !== new Set(wanted.map((a) => a.code)).size) {
    throw new DomainError(404, "addon_not_available", "One of the add-ons is not available.");
  }
  const chosen = wanted.map((w) => ({ addon: addons.find((a) => a.code === w.code)!, quantity: w.quantity }));
  return { plan, version, chosen };
}

function amountOf(planPrice: bigint, items: Array<{ unit: bigint; quantity: number }>): bigint {
  return items.reduce((a, i) => a + i.unit * BigInt(i.quantity), planPrice);
}

export type SubscribeResult =
  | { action: "invoice"; invoiceId: string; status: string }
  | { action: "scheduled"; effectiveAt: string };

export async function subscribe(tenantId: string, planCode: string, addonChoices: AddonChoice[] = [], now = new Date()): Promise<SubscribeResult> {
  const { plan, version, chosen } = await purchasable(planCode, addonChoices);
  const items: ItemSet = chosen.map((c) => ({ addonId: c.addon.id, quantity: c.quantity }));

  const result = await prisma.$transaction(async (tx) => {
    const sub = await tx.billingSubscription.findUnique({
      where: { tenantId },
      include: { planVersion: { include: { plan: true } }, items: { include: { addon: true } } },
    });
    if (!sub) throw new DomainError(409, "billing_not_initialised", "Billing is not set up for this workspace yet.");
    // Lock the subscription row for the rest of the transaction.
    await tx.billingSubscription.update({ where: { id: sub.id }, data: { updatedAt: now } });

    // Q6: add-ons under a price-rise notice keep their old price for this workspace.
    const unit = await addonUnitPrices(tx, tenantId, [...chosen.map((c) => c.addon), ...sub.items.map((i) => i.addon)], now);
    const unitOf = (a: { id: string; unitPriceKobo: bigint }) => unit.get(a.id) ?? a.unitPriceKobo;
    const newAmount = amountOf(version.priceKobo, chosen.map((c) => ({ unit: unitOf(c.addon), quantity: c.quantity })));
    const inPaidPeriod = sub.status === "ACTIVE" && !!sub.currentPeriodEnd && sub.currentPeriodEnd > now;

    if (inPaidPeriod) {
      const start = sub.currentPeriodStart ?? now;
      const end = sub.currentPeriodEnd!;
      const currentAmount = amountOf(sub.planVersion.priceKobo, sub.items.map((i) => ({ unit: unitOf(i.addon), quantity: i.quantity })));
      if (newAmount <= currentAmount || version.interval !== sub.planVersion.interval) {
        await tx.billingSubscription.update({
          where: { id: sub.id },
          data: { scheduledChange: { planVersionId: version.id, items } },
        });
        return { action: "scheduled" as const, effectiveAt: end.toISOString() };
      }
      const charge = prorate(newAmount, start, end, now);
      const refund = prorate(currentAmount, start, end, now);
      const lines: LineInput[] = [
        { kind: "PRORATION", description: `${plan.name} for the rest of the period (to ${end.toDateString()})`, quantity: 1, unitKobo: charge },
        { kind: "CREDIT", description: `Unused ${sub.planVersion.plan.name} for the same days`, quantity: 1, unitKobo: -refund },
      ];
      await voidOpenUnpaidInvoices(tx, sub.id, ["PRORATION"]);
      const inv = await issueInvoiceTx(
        tx,
        { tenantId, subscriptionId: sub.id, kind: "PRORATION", planVersionId: version.id, items, lines, periodStart: now, periodEnd: end, dueAt: new Date(now.getTime() + 3 * DAY) },
        now,
      );
      return { action: "invoice" as const, invoiceId: inv.id, status: inv.status };
    }

    // First purchase, or coming back from trial-expired / past-due / suspended / cancelled.
    const periodStart =
      sub.status === "TRIALING" && sub.trialEndsAt && sub.trialEndsAt > now
        ? sub.trialEndsAt // paying early keeps the remaining trial days
        : sub.status === "PAST_DUE" && sub.currentPeriodEnd
          ? sub.currentPeriodEnd // grace days were full access
          : now;
    const periodEnd = addInterval(periodStart, version.interval);
    const lines: LineInput[] = [
      { kind: "PLAN", description: `${plan.name} (${version.interval === "YEAR" ? "yearly" : "monthly"})`, quantity: 1, unitKobo: version.priceKobo },
      ...chosen.map((c) => ({ kind: "ADDON" as const, description: c.addon.name, quantity: c.quantity, unitKobo: unitOf(c.addon) })),
    ];
    await voidOpenUnpaidInvoices(tx, sub.id, ["SUBSCRIPTION", "RENEWAL", "PRORATION"]);
    const inv = await issueInvoiceTx(
      tx,
      { tenantId, subscriptionId: sub.id, kind: "SUBSCRIPTION", planVersionId: version.id, items, lines, periodStart, periodEnd, dueAt: new Date(now.getTime() + DAY) },
      now,
    );
    return { action: "invoice" as const, invoiceId: inv.id, status: inv.status };
  });
  invalidateTenantAccess(tenantId);
  return result;
}

/** BIL-011: owner cancels. Paid periods run to their end; unpaid states cancel now. */
export async function cancelSubscription(tenantId: string, now = new Date()): Promise<{ status: string; effectiveAt: string | null }> {
  const out = await prisma.$transaction(async (tx) => {
    const sub = await tx.billingSubscription.findUnique({ where: { tenantId } });
    if (!sub) throw new DomainError(409, "billing_not_initialised", "Billing is not set up for this workspace yet.");
    const next = transition(sub.status as SubStatus, "OWNER_CANCEL");
    if (sub.status === "ACTIVE") {
      await tx.billingSubscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: true, scheduledChange: Prisma.DbNull } });
      // BIL-013: confirm the cancellation and its end date.
      await enqueueBillingNotice(tx, tenantId, "cancel_scheduled", { date: sub.currentPeriodEnd }, `cancel_scheduled:${sub.id}:${now.toISOString()}`);
      return { status: "ACTIVE", effectiveAt: sub.currentPeriodEnd?.toISOString() ?? null };
    }
    await tx.billingSubscription.update({ where: { id: sub.id }, data: { status: next, cancelledAt: now, cancelAtPeriodEnd: false } });
    await voidOpenUnpaidInvoices(tx, sub.id, ["SUBSCRIPTION", "RENEWAL", "PRORATION"]);
    if (next === "CANCELLED") await enqueueBillingNotice(tx, tenantId, "cancelled", {}, `cancelled:${sub.id}:${now.toISOString()}`);
    return { status: next, effectiveAt: now.toISOString() };
  });
  invalidateTenantAccess(tenantId);
  return out;
}

export async function resumeSubscription(tenantId: string): Promise<void> {
  const sub = await prisma.billingSubscription.findUnique({ where: { tenantId } });
  if (!sub || sub.status !== "ACTIVE" || !sub.cancelAtPeriodEnd) {
    throw new DomainError(409, "nothing_to_resume", "There is no pending cancellation.");
  }
  await prisma.billingSubscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: false } });
  invalidateTenantAccess(tenantId);
}

