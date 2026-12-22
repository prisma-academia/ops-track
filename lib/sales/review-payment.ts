import { prisma } from "@/lib/db/client";
import type { TenantActor } from "@/lib/auth/permissions";
import { rollupSalesLogStatus, salesPaymentInclude } from "@/lib/sales/payments";
import { StockMovementService } from "@/lib/inventory/stock-movement-service";
import { reconcileTankCurrentLiters } from "@/lib/inventory/tank-balance";

type ReviewablePayment = {
  id: string;
  salesLogId: string;
  salesLog: { status: string; reason: string | null; litersSold: unknown; dippingClosingId: string | null; productType: string };
};

/**
 * Approve or reject one sales payment: review record, sale status rollup and,
 * when the sale becomes fully approved, its stock movement. Shared by the
 * single-payment route and STN-006 bulk verification. Callers check
 * permissions, separation of duties and the station-day freeze first.
 */
export async function reviewSalesPayment(
  actor: Pick<TenantActor, "tenantId" | "userId">,
  stationId: string,
  payment: ReviewablePayment,
  status: "APPROVED" | "REJECTED",
  reason: string | null | undefined,
) {
  return prisma.$transaction(async (tx) => {
      const updated = await tx.salesPayment.update({
        where: { id: payment.id },
        data: {
          status: status,
          reason: reason || null,
        },
        include: salesPaymentInclude,
      });

      await tx.salesPaymentReview.create({
        data: {
          tenantId: actor.tenantId,
          paymentId: payment.id,
          status: status,
          reason: reason || null,
          reviewedById: actor.userId,
        },
      });

      const allPayments = await tx.salesPayment.findMany({ where: { salesLogId: payment.salesLogId } });
      const rollup = rollupSalesLogStatus(allPayments);

      await tx.salesLog.update({
        where: { id: payment.salesLogId },
        data: {
          status: rollup,
          reason: status === "REJECTED" ? reason || null : payment.salesLog.reason,
          approvedById: actor.userId,
          approvedAt: new Date(),
        },
      });

      if (rollup === "APPROVED" && payment.salesLog.status !== "APPROVED" && Number(payment.salesLog.litersSold) > 0) {
        let tankId: string | null = null;
        if (payment.salesLog.dippingClosingId) {
          const closing = await tx.dippingClosing.findUnique({
            where: { id: payment.salesLog.dippingClosingId },
            include: { session: true },
          });
          if (closing) tankId = closing.session.tankId;
        }
        if (!tankId) {
          const tank = await tx.tank.findFirst({
            where: { 
              stationId, 
              tenantId: actor.tenantId, 
              productType: payment.salesLog.productType as never 
            },
            orderBy: { currentLiters: "desc" },
          });
          if (tank) tankId = tank.id;
        }

        if (tankId) {
          await StockMovementService.recordRetailSale(tx as never, {
            tenantId: actor.tenantId,
            stationId,
            tankId,
            productType: payment.salesLog.productType as never,
            quantity: Number(payment.salesLog.litersSold),
            referenceId: payment.salesLogId,
            notes: `Retail sale ${payment.salesLog.dippingClosingId ? "from dipping" : ""} approved`,
            recordedById: actor.userId,
          });
          await reconcileTankCurrentLiters(tx as never, tankId);
        }
      }

      return updated;
  });
}
