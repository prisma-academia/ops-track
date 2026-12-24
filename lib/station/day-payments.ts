import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { assertApproval } from "@/lib/auth/approvals";
import { reviewSalesPayment } from "@/lib/sales/review-payment";
import { assertDayEditable } from "./day";

/** STN-006 (US-3.5): the day's sales payments and bulk verification. */

export async function dayOf(actor: TenantActor, stationId: string, dayId: string) {
  const day = await prisma.stationDay.findFirst({ where: { id: dayId, tenantId: actor.tenantId, stationId }, select: { id: true, businessDate: true, status: true } });
  if (!day) throw new DomainError(404, "not_found", "Station day not found.");
  return day;
}

export async function listDayPayments(actor: TenantActor, stationId: string, dayId: string) {
  const day = await dayOf(actor, stationId, dayId);
  const rows = await prisma.salesPayment.findMany({
    where: { tenantId: actor.tenantId, salesLog: { stationId, logDate: day.businessDate } },
    orderBy: [{ status: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      method: true,
      amount: true,
      status: true,
      reason: true,
      receiptUrl: true,
      bankAccount: { select: { bankName: true, accountName: true } },
      salesLog: { select: { id: true, productType: true, litersSold: true, recordedById: true, recordedBy: { select: { firstName: true, lastName: true, email: true } } } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    method: r.method,
    amount: Number(r.amount),
    status: r.status,
    reason: r.reason,
    receiptUrl: r.receiptUrl,
    bank: r.bankAccount ? `${r.bankAccount.bankName} · ${r.bankAccount.accountName}` : null,
    product: r.salesLog.productType,
    litres: Number(r.salesLog.litersSold),
    recordedBy: [r.salesLog.recordedBy.firstName, r.salesLog.recordedBy.lastName].filter(Boolean).join(" ") || r.salesLog.recordedBy.email,
    ownRecord: r.salesLog.recordedById === actor.userId,
  }));
}

export type BulkResult = { paymentId: string; ok: boolean; error?: string };

/** Approve or reject many pending payments of one day. Each is its own transaction; failures are reported, not fatal. */
export async function bulkReviewDayPayments(actor: TenantActor, stationId: string, dayId: string, input: { paymentIds: string[]; status: "APPROVED" | "REJECTED"; reason?: string | null }) {
  const day = await dayOf(actor, stationId, dayId);
  await assertDayEditable(actor.tenantId, stationId, day.businessDate.toISOString().slice(0, 10), { reviewing: true });
  if (input.status === "REJECTED" && !input.reason?.trim()) throw new DomainError(400, "reason_required", "A reason is required when rejecting payments.");
  const payments = await prisma.salesPayment.findMany({
    where: { id: { in: input.paymentIds }, tenantId: actor.tenantId, salesLog: { stationId, logDate: day.businessDate } },
    include: { salesLog: true },
  });
  const found = new Map(payments.map((p) => [p.id, p]));
  const results: BulkResult[] = [];
  for (const id of input.paymentIds) {
    const p = found.get(id);
    if (!p) {
      results.push({ paymentId: id, ok: false, error: "Not a payment of this day." });
      continue;
    }
    if (p.status !== "PENDING") {
      results.push({ paymentId: id, ok: false, error: "Already reviewed." });
      continue;
    }
    try {
      await assertApproval(actor, "payment.review", { permission: PERMISSIONS.TENANT_SHIFTS_WRITE.key, recordedById: p.salesLog.recordedById, amount: Number(p.amount), scope: { stationId } });
      // Re-read the sale inside the loop: an earlier payment of the same sale may have changed its status.
      const sale = await prisma.salesLog.findUniqueOrThrow({ where: { id: p.salesLogId } });
      await reviewSalesPayment(actor, stationId, { ...p, salesLog: sale }, input.status, input.reason ?? null);
      results.push({ paymentId: id, ok: true });
    } catch (err) {
      results.push({ paymentId: id, ok: false, error: err instanceof Error ? err.message : "Review failed." });
    }
  }
  return results;
}
