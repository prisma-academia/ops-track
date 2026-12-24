import { z } from "zod";
import { syncOrderStatus } from "@/lib/fleet/order-status";
import { assertOrderNotClosed } from "@/lib/fleet/order-closed";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { isStationLedgerTransaction } from "@/lib/finance/fleet-ledger";
import {
  orderPaymentStatusFromPaid,
  orderTotalPayable,
} from "@/lib/fleet/order-payables";
import {
  buildOrderPayableInput,
  orderPayablePrismaInclude,
} from "@/lib/fleet/suppliers";
import { reverseTaxJournalsQuietly, voidTaxEntries } from "@/lib/tax/entries";
import { reverseFleetPaymentQuietly } from "@/lib/ledger/fleet-payments";

const MetadataSchema = z.object({
  description: z.string().optional().nullable(),
  receiptUrl: z.string().optional().nullable(),
});

// ────────────────────────────────────────────
// PATCH  – update metadata-only fields
// ────────────────────────────────────────────
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireTenantActor(
      PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key,
      "FLEET",
    );
    const body = MetadataSchema.parse(await request.json());
    const meta = requestMeta(request);

    const existing = await prisma.transaction.findFirst({
      where: { id, tenantId: actor.tenantId },
    });
    if (!existing || isStationLedgerTransaction(existing)) {
      throw new DomainError(404, "not_found", "Payment not found.");
    }

    const before = {
      description: existing.description,
      receiptUrl: existing.receiptUrl,
    };

    const updated = await prisma.transaction.update({
      where: { id },
      data: {
        ...(body.description !== undefined
          ? { description: body.description }
          : {}),
        ...(body.receiptUrl !== undefined
          ? { receiptUrl: body.receiptUrl }
          : {}),
      },
    });

    await audit({
      module: "FLEET",
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "payment.metadata.update",
      tenantId: actor.tenantId,
      targetType: "Transaction",
      targetId: id,
      before: before as object,
      after: {
        description: updated.description,
        receiptUrl: updated.receiptUrl,
      } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return ok({ transaction: updated });
  } catch (e) {
    return handleError(e);
  }
}

// ────────────────────────────────────────────
// DELETE – hard-delete with financial reversal
// ────────────────────────────────────────────
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireTenantActor(
      PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key,
      "FLEET",
    );
    const meta = requestMeta(request);

    const transaction = await prisma.transaction.findFirst({
      where: { id, tenantId: actor.tenantId },
      include: {
        delivery: true,
        customer: true,
        transport: true,
        order: true,
        supplier: true,
      },
    });

    if (!transaction || isStationLedgerTransaction(transaction)) {
      throw new DomainError(404, "not_found", "Payment not found.");
    }
    // FLT-001: payments on a Closed order stay as they are.
    await assertOrderNotClosed(actor.tenantId, transaction.orderId);

    const amount = Number(transaction.amount);

    let voidedTax: { id: string; journalId: string | null }[] = [];
    await prisma.$transaction(async (tx) => {
      // FIN-011: deleting a WHT row takes its tax off the report (the journal is reversed below).
      voidedTax = await voidTaxEntries(tx, { tenantId: actor.tenantId, sourceType: "SupplierPayment", sourceId: id });

      // ── INFLOW reversals ──────────────────────────────────
      if (transaction.type === "INFLOW") {
        // 1. If the payment method was DEPOSIT, the customer's depositBalance
        //    was *decremented* on creation → restore it.
        if (transaction.paymentMethod === "DEPOSIT" && transaction.customerId) {
          await tx.customer.update({
            where: { id: transaction.customerId },
            data: { depositBalance: { increment: amount } },
          });
        }

        // 2. If this was an ADVANCE_DEPOSIT with no deliveryId, the customer's
        //    depositBalance was *incremented* on creation → reverse it.
        if (
          transaction.paymentType === "ADVANCE_DEPOSIT" &&
          !transaction.deliveryId &&
          transaction.paymentMethod !== "DEPOSIT" &&
          transaction.customerId
        ) {
          // Guard: check the customer still has enough balance
          const customer = await tx.customer.findUnique({
            where: { id: transaction.customerId },
          });
          if (customer && Number(customer.depositBalance) < amount) {
            throw new DomainError(
              400,
              "deposit_spent",
              "Cannot delete — deposit funds have already been applied to deliveries. " +
                `Current balance: ₦${Number(customer.depositBalance).toLocaleString()}, ` +
                `payment amount: ₦${amount.toLocaleString()}.`,
            );
          }
          await tx.customer.update({
            where: { id: transaction.customerId },
            data: { depositBalance: { decrement: amount } },
          });
        }

        // 3. If linked to a delivery, reverse paymentReceived and recalculate status.
        if (transaction.deliveryId && transaction.delivery) {
          // Get the *current* delivery state (not the stale include)
          const currentDelivery = await tx.delivery.findUnique({
            where: { id: transaction.deliveryId },
          });
          if (currentDelivery) {
            const newPaymentReceived = Math.max(
              0,
              Number(currentDelivery.paymentReceived) - amount,
            );
            const transportFee =
              currentDelivery.transportCostBorneBy === "CLIENT"
                ? Number(currentDelivery.transportCost || 0)
                : 0;
            const totalSaleAmount =
              Number(currentDelivery.totalExpectedAmount) + transportFee;

            let status: "UNPAID" | "PART_PAID" | "CLEARED";
            if (newPaymentReceived >= totalSaleAmount) {
              status = "CLEARED";
            } else if (newPaymentReceived > 0) {
              status = "PART_PAID";
            } else {
              status = "UNPAID";
            }

            await tx.delivery.update({
              where: { id: transaction.deliveryId },
              data: {
                paymentReceived: newPaymentReceived,
                status,
              },
            });
          }
        }
      }

      // ── OUTFLOW reversals ─────────────────────────────────
      if (transaction.type === "OUTFLOW") {
        // Transport payment: decrement netTransportFeePaid
        if (
          transaction.category === "TRANSPORT_PAYMENT" &&
          transaction.transportId
        ) {
          const currentTransport = await tx.transport.findUnique({
            where: { id: transaction.transportId },
          });
          if (currentTransport) {
            await tx.transport.update({
              where: { id: transaction.transportId },
              data: {
                netTransportFeePaid: Math.max(
                  0,
                  Number(currentTransport.netTransportFeePaid) - amount,
                ),
              },
            });
          }
        }
        // EXPENSE: no linked aggregates to reverse.

        if (
          transaction.category === "SUPPLIER_PAYMENT" &&
          transaction.supplierId
        ) {
          if (transaction.paymentMethod === "DEPOSIT") {
            await tx.supplier.update({
              where: { id: transaction.supplierId },
              data: { depositBalance: { increment: amount } },
            });
          }

          if (
            transaction.paymentType === "ADVANCE_DEPOSIT" &&
            !transaction.orderId &&
            transaction.paymentMethod !== "DEPOSIT"
          ) {
            const supplier = await tx.supplier.findUnique({
              where: { id: transaction.supplierId },
            });
            if (supplier && Number(supplier.depositBalance) < amount) {
              throw new DomainError(
                400,
                "deposit_spent",
                "Cannot delete — supplier deposit has already been applied to orders. " +
                  `Current balance: ₦${Number(supplier.depositBalance).toLocaleString()}, ` +
                  `payment amount: ₦${amount.toLocaleString()}.`,
              );
            }
            await tx.supplier.update({
              where: { id: transaction.supplierId },
              data: { depositBalance: { decrement: amount } },
            });
          }

          if (transaction.orderId) {
            const currentOrder = await tx.order.findUnique({
              where: { id: transaction.orderId },
              include: orderPayablePrismaInclude,
            });
            const paySupplier = transaction.supplierId
              ? await tx.supplier.findUnique({
                  where: { id: transaction.supplierId },
                  select: { supplierType: true },
                })
              : null;
            if (currentOrder) {
              const newPaymentPaid = Math.max(
                0,
                Number(currentOrder.paymentPaid) - amount,
              );
              const totalPayable = orderTotalPayable(
                buildOrderPayableInput(currentOrder, paySupplier?.supplierType),
              );
              const paymentStatus = orderPaymentStatusFromPaid(
                totalPayable,
                newPaymentPaid,
              );
              await tx.order.update({
                where: { id: transaction.orderId },
                data: {
                  paymentPaid: newPaymentPaid,
                  paymentStatus,
                },
              });
            }
          }
        }
      }

      // ── Delete the transaction ────────────────────────────
      await tx.transaction.delete({ where: { id } });
    });

    // Audit with full before snapshot
    await audit({
      module: "FLEET",
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "payment.delete",
      tenantId: actor.tenantId,
      targetType: "Transaction",
      targetId: id,
      before: {
        type: transaction.type,
        category: transaction.category,
        amount: transaction.amount.toString(),
        paymentType: transaction.paymentType,
        paymentMethod: transaction.paymentMethod,
        deliveryId: transaction.deliveryId,
        transportId: transaction.transportId,
        customerId: transaction.customerId,
        reference: transaction.reference,
      } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    await reverseTaxJournalsQuietly(actor.tenantId, voidedTax, "Supplier payment WHT deleted", actor.userId);
    await reverseFleetPaymentQuietly(actor.tenantId, id, actor.userId);
    // FLT-001: order status follows its trips and payments.
    await syncOrderStatus(transaction.orderId);
    return ok({ deleted: true });
  } catch (e) {
    return handleError(e);
  }
}
