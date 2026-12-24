import { z } from "zod";
import { syncOrderStatus } from "@/lib/fleet/order-status";
import { assertOrderNotClosed } from "@/lib/fleet/order-closed";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { assertOptionalBankAccount } from "@/lib/bank-accounts/assert-usable";
import {
  orderPaymentStatusFromPaid,
  orderTotalPayable,
} from "@/lib/fleet/order-payables";
import {
  buildOrderPayableInput,
  normalizeSupplierName,
  orderPayablePrismaInclude,
} from "@/lib/fleet/suppliers";
import { idempotent } from "@/lib/api/idempotency";
import { pickRule, taxOn, loadRules } from "@/lib/tax/rules";
import { postTaxEntryQuietly, recordTaxEntry } from "@/lib/tax/entries";
import { postFleetPaymentQuietly } from "@/lib/ledger/fleet-payments";
import { businessDateOf } from "@/lib/shared/time";

const OutflowSupplierSchema = z.object({
  supplierId: z.string(),
  orderId: z.string().optional().nullable(),
  amount: z.number().positive(),
  paymentType: z.enum([
    "ADVANCE_DEPOSIT",
    "PART_PAYMENT",
    "FULL_SETTLEMENT",
    "DEBT_CLEARANCE",
  ]),
  paymentMethod: z.enum(["CASH", "POS", "BANK_TRANSFER", "CHEQUE", "DEPOSIT"]),
  reference: z.string().optional().nullable(),
  receiptUrl: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  bankAccountId: z.string().optional(),
  /** FIN-011: withhold tax under this WHT rule (purchases); the amount above is the gross settled. */
  whtRuleId: z.string().optional().nullable(),
  /**
   * FLT-001 follow-up (`06` L7): paying an order more than it owes is a
   * prepayment and must be asked for explicitly; without this flag the
   * payment is refused with 409 `order_overpaid`. Every supplier payment is
   * already posted to supplier prepayments and deposits (1400) in the ledger.
   */
  prepayment: z.boolean().optional(),
});

function orderMatchesSupplier(
  order: {
    supplierId: string | null;
    supplier: string | null;
  },
  supplier: { id: string; name: string },
) {
  if (order.supplierId && order.supplierId !== supplier.id) return false;
  if (
    !order.supplierId &&
    order.supplier &&
    normalizeSupplierName(order.supplier) !== supplier.name
  ) {
    return false;
  }
  return true;
}

async function postHandler(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(
      PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key,
      "FLEET",
    );
    const body = OutflowSupplierSchema.parse(await request.json());
    const meta = requestMeta(request);

    if (
      body.paymentMethod !== "CASH" &&
      body.paymentMethod !== "DEPOSIT" &&
      !body.bankAccountId
    ) {
      throw new DomainError(
        400,
        "invalid_input",
        "Bank account is required for this payment method.",
      );
    }
    await assertOptionalBankAccount({
      accountId: body.bankAccountId,
      tenantId: actor.tenantId,
      context: "FLEET",
    });
    // FLT-001: a Closed order (settled, last activity in a closed month) takes no more payments.
    await assertOrderNotClosed(actor.tenantId, body.orderId);

    // FIN-011: WHT withheld from the supplier. `amount` is what the payment settles; the cash paid is amount − WHT.
    let wht = 0;
    let whtRule: { id: string; ratePercent: { toString(): string }; itemCode: string | null } | null = null;
    if (body.whtRuleId) {
      const today = businessDateOf(new Date());
      const rules = await loadRules(actor.tenantId, "WHT", "PURCHASES");
      const chosen = rules.find((r) => r.id === body.whtRuleId) ?? null;
      if (!chosen || pickRule([chosen], { kind: "WHT", appliesTo: "PURCHASES", itemCode: chosen.itemCode, day: today }) === null) {
        throw new DomainError(400, "tax_rule_not_found", "That WHT rule isn't active today.");
      }
      if (body.paymentMethod === "DEPOSIT") {
        throw new DomainError(400, "wht_not_allowed", "WHT is withheld when money is paid, not when a deposit is used.");
      }
      whtRule = chosen;
      wht = Number(taxOn(body.amount, chosen.ratePercent.toString()).toFixed(2));
      if (wht >= body.amount) throw new DomainError(400, "invalid_input", "WHT can't take the whole payment.");
    }
    const cashPaid = Math.round((body.amount - wht) * 100) / 100;
    let taxEntryId: string | null = null;
    let prepaidAbovePayable = 0;

    const transaction = await prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.findFirst({
        where: { id: body.supplierId, tenantId: actor.tenantId },
      });
      if (!supplier) {
        throw new DomainError(404, "not_found", "Supplier not found.");
      }

      const orderId = body.orderId ?? null;
      const order = orderId
        ? await tx.order.findFirst({
            where: { id: orderId, tenantId: actor.tenantId },
            include: orderPayablePrismaInclude,
          })
        : null;

      if (order && !orderMatchesSupplier(order, supplier)) {
        throw new DomainError(
          400,
          "invalid_input",
          "Order does not belong to this supplier.",
        );
      }

      if (body.paymentMethod === "DEPOSIT") {
        if (Number(supplier.depositBalance) < body.amount) {
          throw new DomainError(
            402,
            "insufficient_deposit",
            `Insufficient deposit balance. Available: ₦${Number(supplier.depositBalance).toLocaleString()}`,
          );
        }
        await tx.supplier.update({
          where: { id: supplier.id },
          data: { depositBalance: { decrement: body.amount } },
        });
      }

      const trx = await tx.transaction.create({
        data: {
          tenantId: actor.tenantId,
          type: "OUTFLOW",
          category: "SUPPLIER_PAYMENT",
          paymentType: body.paymentType,
          amount: cashPaid,
          paymentMethod: body.paymentMethod,
          reference: body.reference,
          receiptUrl: body.receiptUrl,
          description: body.description,
          supplierId: supplier.id,
          orderId: order?.id ?? null,
          bankAccountId: body.bankAccountId,
          paymentPurpose: order
            ? `Supplier payment for order ${order.reference || order.id}`
            : "Supplier advance deposit",
        },
      });

      if (whtRule && wht > 0) {
        // The withheld part settles the supplier too, but stays with us until it is remitted to NRS: no bank account.
        const whtTrx = await tx.transaction.create({
          data: {
            tenantId: actor.tenantId,
            type: "OUTFLOW",
            category: "SUPPLIER_PAYMENT",
            paymentType: body.paymentType,
            amount: wht,
            reference: body.reference ? `${body.reference}-WHT`.slice(0, 120) : null,
            description: `WHT withheld at ${whtRule.ratePercent.toString()}% (to remit to NRS)`,
            supplierId: supplier.id,
            orderId: order?.id ?? null,
            paymentPurpose: "WHT withheld from supplier payment",
          },
        });
        const entry = await recordTaxEntry(tx, {
          tenantId: actor.tenantId, kind: "WHT", direction: "WHT_PAYABLE", sourceType: "SupplierPayment", sourceId: whtTrx.id,
          sourceLabel: body.reference || (order ? `Order ${order.reference || order.id}` : "Supplier payment"),
          partyType: "Supplier", partyId: supplier.id, partyName: supplier.name, itemCode: whtRule.itemCode,
          baseAmount: body.amount, ratePercent: whtRule.ratePercent.toString(), taxAmount: wht,
          businessDate: businessDateOf(new Date()), taxRuleId: whtRule.id, createdById: actor.userId,
        });
        taxEntryId = entry.id;
      }

      if (
        body.paymentType === "ADVANCE_DEPOSIT" &&
        !orderId &&
        body.paymentMethod !== "DEPOSIT"
      ) {
        await tx.supplier.update({
          where: { id: supplier.id },
          data: { depositBalance: { increment: body.amount } },
        });
      }

      if (order) {
        const newPaymentPaid = Number(order.paymentPaid) + body.amount;
        const totalPayable = orderTotalPayable(
          buildOrderPayableInput(order, supplier.supplierType),
        );
        const over = Math.round((newPaymentPaid - totalPayable) * 100) / 100;
        if (over > 0.01 && !body.prepayment) {
          throw new DomainError(
            409,
            "order_overpaid",
            `This pays ₦${over.toLocaleString("en-NG")} more than order ${order.reference || order.id} owes (₦${Math.max(0, totalPayable - Number(order.paymentPaid)).toLocaleString("en-NG")} left). Pay less, or send it as a prepayment.`,
          );
        }
        prepaidAbovePayable = Math.max(0, over);
        const paymentStatus = orderPaymentStatusFromPaid(
          totalPayable,
          newPaymentPaid,
        );

        await tx.order.update({
          where: { id: order.id },
          data: {
            paymentPaid: newPaymentPaid,
            paymentStatus,
            supplierId: order.supplierId ?? supplier.id,
          },
        });
      }

      return trx;
    });

    await audit({
      module: "FLEET",
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "payment.supplier.outflow.create",
      tenantId: actor.tenantId,
      targetType: "Transaction",
      targetId: transaction.id,
      after: {
        amount: transaction.amount.toString(),
        paymentType: transaction.paymentType,
        supplierId: body.supplierId,
        whtWithheld: wht,
        cashPaid,
        ...(prepaidAbovePayable > 0 ? { prepaidAbovePayable } : {}),
      } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    // FIN-011: Dr supplier prepayments / Cr WHT payable, after the payment commits.
    await postTaxEntryQuietly(taxEntryId);
    // FIN-011: the cash part too: Dr supplier prepayments / Cr bank (or cash).
    await postFleetPaymentQuietly(transaction.id);
    // FLT-001: order status follows its trips and payments.
    await syncOrderStatus(transaction.orderId);
    return ok({ transaction, whtWithheld: wht, cashPaid });
  } catch (e) {
    console.error("Supplier outflow error:", e);
    return handleError(e);
  }
}

// ARCH-007: a retried submit with the same Idempotency-Key replays the first result.
export const POST = idempotent(postHandler);
