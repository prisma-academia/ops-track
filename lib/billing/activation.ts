import { prisma } from "@/lib/db/client";
import { Prisma } from "@/lib/generated/prisma/client";
import { enqueueBillingNotice } from "./comms";

/** The interactive-transaction client of the extended Prisma client. */
export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

type PaidInvoice = {
  id?: string;
  number?: string | null;
  totalKobo?: bigint;
  tenantId: string;
  subscriptionId: string | null;
  itemsJson?: unknown;
  planVersionId: string | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  kind: string;
};

/**
 * Shared by the Yusr webhook, credit settlement and ₦0 invoices: a paid
 * invoice (re)activates its subscription, switches it to the plan the invoice
 * bought, and moves the period forward (proration invoices keep the period).
 */
export async function applyPaidInvoice(tx: Tx, invoice: PaidInvoice): Promise<void> {
  // BIL-013: receipt e-mail, committed with the payment (outbox, once per invoice).
  if (invoice.id && invoice.totalKobo !== undefined && invoice.totalKobo > BigInt(0)) {
    await enqueueBillingNotice(tx, invoice.tenantId, "payment_received", { amountKobo: invoice.totalKobo, invoiceNumber: invoice.number ?? null }, `payment_received:${invoice.id}`);
  }
  if (!invoice.subscriptionId) return;
  await tx.billingSubscription.update({
    where: { id: invoice.subscriptionId },
    data: {
      status: "ACTIVE",
      graceEndsAt: null,
      cancelledAt: null,
      ...(invoice.planVersionId ? { planVersionId: invoice.planVersionId } : {}),
      ...(invoice.kind !== "PRORATION" && invoice.periodStart ? { currentPeriodStart: invoice.periodStart } : {}),
      ...(invoice.kind !== "PRORATION" && invoice.periodEnd ? { currentPeriodEnd: invoice.periodEnd } : {}),
      ...(invoice.planVersionId ? { scheduledChange: Prisma.DbNull } : {}),
    },
  });
  // Add-ons count only once paid: replace the items with the invoice's set.
  const items = parseItems(invoice.itemsJson);
  if (items) {
    await tx.billingSubscriptionItem.deleteMany({ where: { subscriptionId: invoice.subscriptionId } });
    for (const i of items) {
      if (i.quantity <= 0) continue;
      await tx.billingSubscriptionItem.create({
        data: { tenantId: invoice.tenantId, subscriptionId: invoice.subscriptionId, addonId: i.addonId, quantity: i.quantity },
      });
    }
  }
}

export type ItemSet = Array<{ addonId: string; quantity: number }>;

export function parseItems(raw: unknown): ItemSet | null {
  if (!Array.isArray(raw)) return null;
  return raw
    .filter((r): r is { addonId: string; quantity: number } => !!r && typeof r.addonId === "string" && Number.isInteger(r.quantity))
    .map((r) => ({ addonId: r.addonId, quantity: r.quantity }));
}

/** Serialise credit spending per tenant: row-lock the tenant's single subscription. */
export async function lockTenantBilling(tx: Tx, tenantId: string): Promise<void> {
  await tx.billingSubscription.updateMany({ where: { tenantId }, data: { updatedAt: new Date() } });
}
