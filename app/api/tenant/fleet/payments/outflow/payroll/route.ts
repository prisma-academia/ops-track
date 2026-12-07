import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { assertOptionalBankAccount } from "@/lib/bank-accounts/assert-usable";
import { assertStationPayrollPayee, formatPayeeName } from "@/lib/finance/payroll-payee";
import { FinanceService } from "@/lib/finance/finance-service";

const PayrollOutflowSchema = z.object({
  stationId: z.string().min(1),
  payeeUserId: z.string().min(1),
  amount: z.number().positive(),
  description: z.string().min(1),
  paymentMethod: z.enum(["CASH", "POS", "BANK_TRANSFER", "CHEQUE", "DEPOSIT"]),
  reference: z.string().optional().nullable(),
  receiptUrl: z.string().optional().nullable(),
  bankAccountId: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, "FLEET");
    const body = PayrollOutflowSchema.parse(await request.json());
    const meta = requestMeta(request);

    if (body.paymentMethod !== "CASH" && body.paymentMethod !== "DEPOSIT" && !body.bankAccountId) {
      throw new DomainError(400, "invalid_input", "Bank account is required for this payment method.");
    }

    const station = await prisma.station.findFirst({
      where: { id: body.stationId, tenantId: actor.tenantId },
      select: { id: true, name: true },
    });
    if (!station) {
      throw new DomainError(404, "not_found", "Station not found.");
    }

    const payee = await assertStationPayrollPayee({
      tenantId: actor.tenantId,
      stationId: body.stationId,
      payeeUserId: body.payeeUserId,
    });

    await assertOptionalBankAccount({
      accountId: body.bankAccountId,
      tenantId: actor.tenantId,
      context: "STATION",
      stationId: body.stationId,
    });

    const payeeLabel = formatPayeeName(payee);
    const description =
      body.description.trim() || `Payroll — ${payeeLabel} (${station.name})`;

    const result = await prisma.$transaction(async (tx) => {
      const expense = await tx.expense.create({
        data: {
          tenantId: actor.tenantId,
          stationId: body.stationId,
          context: "STATION",
          category: "SALARY",
          paymentMethod: body.paymentMethod,
          amount: body.amount,
          description,
          receiptUrl: body.receiptUrl ?? null,
          bankAccountId:
            body.paymentMethod === "CASH" || body.paymentMethod === "DEPOSIT"
              ? null
              : body.bankAccountId ?? null,
          payeeUserId: body.payeeUserId,
          status: "APPROVED",
          recordedById: actor.userId,
          approvedById: actor.userId,
        },
      });

      const existingLedger = await tx.transaction.findFirst({
        where: { expenseId: expense.id },
      });
      if (existingLedger) {
        throw new DomainError(409, "conflict", "Ledger entry already exists for this expense.");
      }

      const transaction = await FinanceService.recordExpensePayment(tx as any, {
        tenantId: actor.tenantId,
        expenseId: expense.id,
        context: "STATION",
        expenseCategory: "SALARY",
        stationId: body.stationId,
        amount: expense.amount,
        bankAccountId: expense.bankAccountId,
        paymentMethod: expense.paymentMethod,
        reference: body.reference ?? null,
        receiptUrl: body.receiptUrl ?? null,
        description: `Payroll Payment: ${description}`,
      });

      return { expense, transaction };
    });

    await audit({
      module: "FLEET",
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "payment.payroll.create",
      tenantId: actor.tenantId,
      targetType: "Transaction",
      targetId: result.transaction?.id,
      after: {
        amount: body.amount,
        stationId: body.stationId,
        payeeUserId: body.payeeUserId,
        expenseId: result.expense.id,
      } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return ok(result);
  } catch (e) {
    return handleError(e);
  }
}