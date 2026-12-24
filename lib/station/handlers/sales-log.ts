import { DomainError } from "@/lib/api/domain-error";
import { ok } from "@/lib/api/respond";
import { assertDayEditable } from "@/lib/station/day";
import { audit } from "@/lib/auth/audit";
import { prisma } from "@/lib/db/client";
import { cleanupUploadedFiles } from "@/lib/storage/cleanup";
import type { StationRouteCtx } from "@/lib/station/route-ctx";

/** One sales log: deleting it (moved out of the route, ARCH-003). */


/**
 * Delete a sales log and its associated payments.
 *
 * Only PENDING, DRAFT, and REJECTED sales logs may be deleted.
 * APPROVED and PARTIAL logs are protected — they represent finalized
 * financial records reviewed by a supervisor.
 *
 * Side effects:
 * - Cascade-deletes all SalesPayment rows (via Prisma schema onDelete: Cascade)
 * - Unlinks the associated DippingClosing (nulls generateddeliveryId) so the
 *   closing can regenerate a new sale if needed
 * - Cascade-deletes PENDING/DRAFT/REJECTED child debt repayments
 * - Best-effort deletes uploaded receipt files from Cloudinary/S3
 */
export async function deleteSalesLog({ actor, params, meta }: StationRouteCtx) {
  const { id: stationId, salesLogId } = params;

  const salesLog = await prisma.salesLog.findUnique({
    where: { id: salesLogId },
    include: {
      payments: true,
      debtRepayments: { include: { payments: true } },
    },
  });

  if (!salesLog || salesLog.tenantId !== actor.tenantId || salesLog.stationId !== stationId) {
    throw new DomainError(404, "not_found", "Sales log not found.");
  }
  // STN-001: no changes to a date whose station day is submitted or later.
  await assertDayEditable(actor.tenantId, stationId, salesLog.logDate.toISOString().slice(0, 10));

  // Guard: never delete finalised reports
  if (salesLog.status === "APPROVED" || salesLog.status === "PARTIAL") {
    throw new DomainError(
      400,
      "cannot_delete",
      "Cannot delete an approved or partially approved sales report.",
    );
  }

  // Guard: refuse if any child repayment is APPROVED
  const approvedChildren = salesLog.debtRepayments.filter((r) => r.status === "APPROVED");
  if (approvedChildren.length > 0) {
    throw new DomainError(
      400,
      "has_approved_repayments",
      "Cannot delete this sales report because it has approved debt repayments.",
    );
  }

  // Collect all receipt URLs for cleanup (parent + children + their payments)
  const receiptUrls: (string | null)[] = [
    salesLog.posReceiptUrl,
    salesLog.transferReceiptUrl,
    ...salesLog.payments.map((p) => p.receiptUrl),
  ];
  for (const child of salesLog.debtRepayments) {
    receiptUrls.push(child.posReceiptUrl, child.transferReceiptUrl);
    for (const p of child.payments) {
      receiptUrls.push(p.receiptUrl);
    }
  }

  await prisma.$transaction(async (tx) => {
    // 1. Unlink from DippingClosing 
    await tx.dippingClosing.updateMany({
      where: { generateddeliveryId: salesLogId },
      data: { generateddeliveryId: null },
    });

    // 2. Unlink from Transactions
    await tx.transaction.updateMany({
      where: { salesLogId },
      data: { salesLogId: null },
    });

    // 3. Delete child debt repayments
    if (salesLog.debtRepayments.length > 0) {
      const childIds = salesLog.debtRepayments.map((r) => r.id);
      await tx.salesPayment.deleteMany({
        where: { salesLogId: { in: childIds } },
      });
      await tx.salesLog.deleteMany({
        where: { id: { in: childIds } },
      });
    }

    // 4. Delete payments
    await tx.salesPayment.deleteMany({
      where: { salesLogId },
    });

    // 5. Delete the sales log itself
    await tx.salesLog.delete({ where: { id: salesLogId } });
  });

  cleanupUploadedFiles(receiptUrls, actor.tenantId).catch((err) => {
    console.warn("Receipt cleanup error (non-critical):", err);
  });

  await audit({
    actorType: "TENANT_USER",
    actorId: actor.userId,
    action: "sales.delete",
    tenantId: actor.tenantId,
    targetType: "SalesLog",
    targetId: salesLogId,
    after: {
      productType: salesLog.productType,
      litersSold: Number(salesLog.litersSold),
      status: salesLog.status,
    } as object,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  return ok({ deleted: true });
}
