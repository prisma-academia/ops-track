import { prisma } from "@/lib/db/client";
import type { TenantScope } from "./scope";

/**
 * CON-004 (follow-up): platform invoice reads by id for the invoice PDF.
 * `billingInvoicesRepo(scope)` is the workspace side (owner downloads its
 * own invoice; tenantId in the where). `platformBillingInvoiceForDocument` is
 * the console side and must be called with the platform context bound
 * (console staff read any workspace's invoice).
 */
const include = {
  lines: { orderBy: { id: "asc" as const } },
  tenant: { select: { name: true, companyEmail: true, companyPhone: true, addressLine1: true, addressLine2: true, city: true, region: true } },
  couponRedemption: { select: { coupon: { select: { code: true } } } },
};

export function billingInvoicesRepo(scope: TenantScope) {
  const { db, tenantId } = scope;
  return {
    findForDocument: (id: string) => db.billingInvoice.findFirst({ where: { id, tenantId }, include }),
  };
}

export function platformBillingInvoiceForDocument(id: string) {
  return prisma.billingInvoice.findFirst({ where: { id }, include });
}

export type BillingInvoiceForDocument = NonNullable<Awaited<ReturnType<typeof platformBillingInvoiceForDocument>>>;
