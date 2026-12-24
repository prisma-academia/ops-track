import crypto from "node:crypto";
import { prisma } from "@/lib/db/client";
import type { Prisma } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";
import { logger } from "@/lib/logger";
import { platformYusr } from "@/lib/payments/yusr/client";
import { enqueueBillingNotice } from "./comms";
import { koboJson, ZERO } from "./money";

/**
 * CON-004: console invoices and payments. Call in platform context
 * (requirePlatformActor binds it). Payments are Yusr platform-subscription
 * attempts only; there is no other gateway.
 */

export const INVOICE_STATUSES = ["DRAFT", "OPEN", "PARTIALLY_PAID", "PAID", "VOID", "UNCOLLECTIBLE"] as const;
export const ATTEMPT_STATUSES = ["PENDING", "PAID", "UNDERPAID", "OVERPAID", "EXPIRED", "LATE_PAYMENT", "CANCELLED", "FAILED", "REVERSED"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

const PAGE = 50;

/** Search by invoice number, or by workspace name / slug / id. Newest first, cursor = last id. */
export async function searchInvoices(input: { q?: string; status?: InvoiceStatus; tenantId?: string; cursor?: string; limit?: number }) {
  const take = Math.min(Math.max(input.limit ?? PAGE, 1), 100);
  const q = input.q?.trim();
  const where: Prisma.BillingInvoiceWhereInput = {
    ...(input.status ? { status: input.status } : {}),
    ...(input.tenantId ? { tenantId: input.tenantId } : {}),
    ...(q
      ? {
          OR: [
            { number: { contains: q, mode: "insensitive" } },
            { tenantId: q },
            { tenant: { name: { contains: q, mode: "insensitive" } } },
            { tenant: { slug: { contains: q.toLowerCase() } } },
          ],
        }
      : {}),
  };
  const rows = await prisma.billingInvoice.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    include: { tenant: { select: { id: true, name: true, slug: true } }, _count: { select: { attempts: true } } },
  });
  const more = rows.length > take;
  const page = more ? rows.slice(0, take) : rows;
  return {
    invoices: page.map((i) => ({
      id: i.id,
      number: i.number,
      kind: i.kind,
      status: i.status,
      tenant: i.tenant,
      totalKobo: koboJson(i.totalKobo),
      amountPaidKobo: koboJson(i.amountPaidKobo),
      dueAt: i.dueAt?.toISOString() ?? null,
      issuedAt: i.issuedAt?.toISOString() ?? null,
      paidAt: i.paidAt?.toISOString() ?? null,
      voidedAt: i.voidedAt?.toISOString() ?? null,
      voidReason: i.voidReason,
      discounted: !!i.couponRedemptionId,
      attempts: i._count.attempts,
    })),
    nextCursor: more ? page[page.length - 1]!.id : null,
  };
}

export async function invoiceDetail(id: string) {
  const i = await prisma.billingInvoice.findUnique({
    where: { id },
    include: {
      tenant: { select: { id: true, name: true, slug: true } },
      lines: true,
      attempts: { orderBy: { attempt: "desc" } },
      couponRedemption: { include: { coupon: { select: { code: true } } } },
    },
  });
  if (!i) throw new DomainError(404, "not_found", "Invoice not found.");
  return {
    id: i.id,
    number: i.number,
    kind: i.kind,
    status: i.status,
    tenant: i.tenant,
    currency: i.currency,
    subtotalKobo: koboJson(i.subtotalKobo),
    vatKobo: koboJson(i.vatKobo),
    totalKobo: koboJson(i.totalKobo),
    amountPaidKobo: koboJson(i.amountPaidKobo),
    periodStart: i.periodStart?.toISOString() ?? null,
    periodEnd: i.periodEnd?.toISOString() ?? null,
    dueAt: i.dueAt?.toISOString() ?? null,
    issuedAt: i.issuedAt?.toISOString() ?? null,
    paidAt: i.paidAt?.toISOString() ?? null,
    voidedAt: i.voidedAt?.toISOString() ?? null,
    voidReason: i.voidReason,
    coupon: i.couponRedemption?.coupon.code ?? null,
    lines: i.lines.map((l) => ({ kind: l.kind, description: l.description, quantity: l.quantity, unitKobo: koboJson(l.unitKobo), amountKobo: koboJson(l.amountKobo) })),
    attempts: i.attempts.map((a) => ({
      id: a.id,
      attempt: a.attempt,
      reference: a.reference,
      providerTxnId: a.providerTxnId,
      status: a.status,
      mode: a.mode,
      amountKobo: koboJson(a.amountKobo),
      amountReceivedKobo: koboJson(a.amountReceivedKobo),
      expiresAt: a.expiresAt?.toISOString() ?? null,
      paidAt: a.paidAt?.toISOString() ?? null,
      createdAt: a.createdAt.toISOString(),
    })),
  };
}

/**
 * Staff void with a reason. Only unpaid OPEN/DRAFT invoices: once money has
 * arrived the invoice must be settled or refunded, not voided. The status
 * check and the write are one conditional update, so a payment landing at
 * the same moment wins. Pending Yusr transfers are cancelled best effort;
 * money that still arrives becomes credit or lands in the exceptions queue
 * (reconcile handles money on a closed invoice). A voided RENEWAL is issued
 * again by the next billing run; to waive a period use extend or gift.
 */
/** CON-004: what the void route needs to decide on four-eyes (and refuse early what cannot be voided). */
export async function invoiceForVoid(id: string) {
  const i = await prisma.billingInvoice.findUnique({ where: { id }, select: { id: true, tenantId: true, number: true, status: true, totalKobo: true, amountPaidKobo: true } });
  if (!i) throw new DomainError(404, "not_found", "Invoice not found.");
  if (!(i.status === "OPEN" || i.status === "DRAFT") || i.amountPaidKobo !== ZERO) {
    throw new DomainError(409, "invoice_not_voidable", i.status === "VOID" ? "This invoice is already void." : "Only unpaid open invoices can be voided.");
  }
  return i;
}

type VoidDb = Pick<typeof prisma, "billingInvoice" | "billingPaymentAttempt">;

/** Void an unpaid invoice. `db` is a transaction when a four-eyes approval runs it (CON-004). */
export async function voidInvoice(id: string, reason: string, voidedById: string, now = new Date(), db: VoidDb = prisma) {
  const before = await db.billingInvoice.findUnique({ where: { id }, select: { id: true, tenantId: true, number: true, status: true, kind: true, amountPaidKobo: true } });
  if (!before) throw new DomainError(404, "not_found", "Invoice not found.");
  const r = await db.billingInvoice.updateMany({
    where: { id, status: { in: ["OPEN", "DRAFT"] }, amountPaidKobo: ZERO },
    data: { status: "VOID", voidedAt: now, voidReason: reason, voidedById },
  });
  if (!r.count) {
    throw new DomainError(409, "invoice_not_voidable", before.status === "VOID" ? "This invoice is already void." : "Only unpaid open invoices can be voided.");
  }
  const pending = await db.billingPaymentAttempt.findMany({ where: { invoiceId: id, status: { in: ["PENDING", "UNDERPAID"] }, providerTxnId: { not: null } }, select: { providerTxnId: true } });
  const yusr = pending.length ? platformYusr() : null;
  for (const p of pending) {
    if (!yusr) break;
    await yusr.cancelTransaction(p.providerTxnId!).catch((err: unknown) => logger.warn({ err, invoiceId: id }, "billing_void_cancel_txn_failed"));
  }
  return { before: { status: before.status }, after: { status: "VOID", number: before.number, kind: before.kind, tenantId: before.tenantId, cancelledTransfers: yusr ? pending.length : 0 } };
}

/** Send the invoice e-mail and inbox notice again to the workspace owners. */
export async function resendInvoice(id: string) {
  const i = await prisma.billingInvoice.findUnique({ where: { id } });
  if (!i) throw new DomainError(404, "not_found", "Invoice not found.");
  if (i.status !== "OPEN" && i.status !== "PARTIALLY_PAID") throw new DomainError(409, "invoice_not_resendable", "Only unpaid invoices can be sent again.");
  const version = i.planVersionId ? await prisma.billingPlanVersion.findUnique({ where: { id: i.planVersionId }, include: { plan: true } }) : null;
  await enqueueBillingNotice(
    prisma,
    i.tenantId,
    "renewal_invoice",
    { planName: version?.plan.name, amountKobo: i.totalKobo - i.amountPaidKobo, invoiceNumber: i.number, date: i.dueAt },
    `renewal_invoice:${i.id}:resend:${crypto.randomUUID()}`,
  );
  return { number: i.number, tenantId: i.tenantId };
}

/** Payments queue: Yusr attempts across workspaces, filterable by status. */
export async function listPayments(input: { status?: AttemptStatus; q?: string; cursor?: string; limit?: number }) {
  const take = Math.min(Math.max(input.limit ?? PAGE, 1), 100);
  const q = input.q?.trim();
  const where: Prisma.BillingPaymentAttemptWhereInput = {
    ...(input.status ? { status: input.status } : {}),
    ...(q
      ? {
          OR: [
            { reference: { contains: q } },
            { providerTxnId: q },
            { tenantId: q },
            { invoice: { number: { contains: q, mode: "insensitive" } } },
            { tenant: { name: { contains: q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  const rows = await prisma.billingPaymentAttempt.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    include: { tenant: { select: { id: true, name: true, slug: true } }, invoice: { select: { id: true, number: true, status: true } } },
  });
  const more = rows.length > take;
  const page = more ? rows.slice(0, take) : rows;
  return {
    payments: page.map((a) => ({
      id: a.id,
      reference: a.reference,
      providerTxnId: a.providerTxnId,
      status: a.status,
      mode: a.mode,
      purpose: a.invoiceId ? "invoice" : "credit_topup",
      tenant: a.tenant,
      invoice: a.invoice,
      amountKobo: koboJson(a.amountKobo),
      amountReceivedKobo: koboJson(a.amountReceivedKobo),
      expiresAt: a.expiresAt?.toISOString() ?? null,
      paidAt: a.paidAt?.toISOString() ?? null,
      createdAt: a.createdAt.toISOString(),
    })),
    nextCursor: more ? page[page.length - 1]!.id : null,
  };
}
