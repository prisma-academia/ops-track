import { DomainError } from "@/lib/api/domain-error";
import { assertPeriodOpen } from "@/lib/finance/periods";
import { FinanceService } from "@/lib/finance/finance-service";
import { prisma } from "@/lib/db/client";
import { ledgerSourcesRepo } from "@/lib/db/repositories/ledger-sources";
import type { ExpenseStatus } from "@/lib/generated/prisma/client";
import type { PermissionKey, TenantActor } from "@/lib/auth/permissions";
import { assertApproval } from "@/lib/auth/approvals";
import { defineMachine, recordTransition } from "@/lib/state/machine";
import { postExpenseQuietly } from "@/lib/ledger/expense";

/**
 * FIN-004 (L11): an expense is submitted (PENDING), then approved or rejected;
 * a rejected one can be fixed and resubmitted. Approval posts the payment and
 * can't be flipped back; a paid expense that shouldn't have been is **voided**
 * with a reason, which reverses its journal and its payment entry. Amounts at
 * or above the tenant's policy threshold need the owner, for approval and for
 * a void. Neither is ever done by the person who recorded it.
 */
type ExpenseAction = "approve" | "reject" | "resubmit" | "void";
export const expenseMachine = defineMachine<ExpenseStatus, ExpenseAction>("Expense", {
  approve: { from: ["PENDING"], to: "APPROVED", label: "Approve the expense" },
  reject: { from: ["PENDING"], to: "REJECTED", label: "Reject the expense" },
  resubmit: { from: ["REJECTED"], to: "PENDING", label: "Resubmit the expense" },
  void: { from: ["APPROVED"], to: "VOIDED", label: "Void the expense" },
});
const ACTION_FOR: Record<ExpenseStatus, ExpenseAction> = { APPROVED: "approve", REJECTED: "reject", PENDING: "resubmit", VOIDED: "void" };

/**
 * Check a requested status change. Returns false when nothing changes (same
 * status: an edit of a pending expense, or a repeated approval), true when the
 * caller should apply it.
 */
export async function assertExpenseDecision(
  actor: TenantActor,
  expense: { status: ExpenseStatus; amount: unknown; recordedById: string; tenantId: string; category?: string | null; stationId?: string | null },
  target: ExpenseStatus,
  permission: PermissionKey,
): Promise<boolean> {
  if (target === expense.status) return false;
  if (target === "VOIDED") throw new DomainError(400, "validation_error", "Void an expense with its void action and a reason.");
  expenseMachine.next(expense.status, ACTION_FOR[target]);
  if (target === "PENDING") return true; // resubmission by whoever can write expenses
  // ID-002: permission, maker ≠ checker, owner threshold and the approver's own limit.
  await assertApproval(actor, target === "APPROVED" ? "expense.approve" : "expense.reject", { permission, recordedById: expense.recordedById, amount: Number(expense.amount), scope: { category: expense.category, stationId: expense.stationId } });
  return true;
}

export async function applyExpenseStatus(
  db: any,
  params: {
    expenseId: string;
    tenantId: string;
    actorUserId: string;
    status: "APPROVED" | "REJECTED" | "PENDING";
    bankAccountId?: string | null;
  },
) {
  const expense = await ledgerSourcesRepo(db).expense(params.expenseId);
  if (!expense || expense.tenantId !== params.tenantId) {
    throw new DomainError(404, "not_found", "Expense record not found.");
  }

  if (expense.status === "APPROVED" && params.status === "APPROVED") {
    return expense;
  }
  if (expense.status === "APPROVED") {
    throw new DomainError(409, "invalid_transition", "This expense is approved and paid; it can't be changed. Void it instead.");
  }
  if (expense.status === "VOIDED") {
    throw new DomainError(409, "invalid_transition", "This expense was voided; record a new one instead.");
  }
  await assertPeriodOpen(params.tenantId, expense.createdAt, db);

  const updated = await db.expense.update({
    where: { id: params.expenseId },
    data: {
      status: params.status,
      bankAccountId: params.bankAccountId !== undefined ? params.bankAccountId : expense.bankAccountId,
      approvedById: params.status === "PENDING" ? null : params.actorUserId,
    },
  });

  if (expense.status !== params.status) {
    await recordTransition(db, { tenantId: params.tenantId, aggregateType: "Expense", aggregateId: updated.id, action: ACTION_FOR[params.status as ExpenseStatus], fromState: expense.status, toState: params.status, actorId: params.actorUserId });
  }

  if (params.status === "APPROVED") {
    const existingLedger = await db.transaction.findFirst({
      where: { expenseId: updated.id },
    });
    if (!existingLedger) {
      await FinanceService.recordExpensePayment(db, {
        tenantId: params.tenantId,
        expenseId: updated.id,
        context: updated.context,
        stationId: updated.stationId,
        truckId: updated.truckId,
        amount: updated.amount,
        bankAccountId: updated.bankAccountId,
        description: `Expense Payment: ${updated.description}`,
      });
    }
    // DM-003: the double-entry ledger (idempotent, never blocks the approval).
    await postExpenseQuietly(updated.id);
  }

  return updated;
}

/**
 * FIN-004 (L11 Approved → Voided): cancel a paid expense. The reason is kept;
 * the payment entry gets a mirror entry (so bank balances add it back) and
 * the journal is reversed, dated today, so a closed month is corrected in the
 * current one. Voiding twice changes nothing. Same approval rules as approving.
 */
export async function voidExpense(
  actor: TenantActor,
  input: { expenseId: string; reason: string; permission: PermissionKey; context?: "STATION" | "FLEET" },
) {
  const reason = input.reason.trim();
  if (reason.length < 3) throw new DomainError(400, "validation_error", "Give a reason for voiding the expense.");
  const expense = await ledgerSourcesRepo().expense(input.expenseId);
  if (!expense || expense.tenantId !== actor.tenantId || (input.context && expense.context !== input.context)) {
    throw new DomainError(404, "not_found", "Expense record not found.");
  }
  if (expense.status === "VOIDED") return { expense, changed: false };
  expenseMachine.next(expense.status, "void");
  await assertApproval(actor, "expense.void", { permission: input.permission, recordedById: expense.recordedById, amount: Number(expense.amount), scope: { category: expense.category, stationId: expense.stationId } });

  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    // Claim the change, so two voids at once (or a void racing an edit) apply once.
    const claimed = await tx.expense.updateMany({
      where: { id: expense.id, tenantId: actor.tenantId, status: "APPROVED" },
      data: { status: "VOIDED", voidedAt: now, voidedById: actor.userId, voidReason: reason },
    });
    if (!claimed.count) throw new DomainError(409, "invalid_transition", "This expense has just changed. Refresh and try again.");
    const payments = await tx.transaction.findMany({ where: { tenantId: actor.tenantId, expenseId: expense.id, type: "OUTFLOW" } });
    for (const p of payments) {
      await tx.transaction.create({
        data: {
          tenantId: actor.tenantId,
          expenseId: expense.id,
          stationId: p.stationId,
          truckId: p.truckId,
          type: "INFLOW",
          category: p.category,
          amount: p.amount,
          paymentMethod: p.paymentMethod,
          paymentPurpose: "Expense void",
          description: `Void of expense payment: ${reason}`.slice(0, 2000),
          bankAccountId: p.bankAccountId,
        },
      });
    }
    await recordTransition(tx, { tenantId: actor.tenantId, aggregateType: "Expense", aggregateId: expense.id, action: "void", fromState: "APPROVED", toState: "VOIDED", actorId: actor.userId, reason });
    return tx.expense.findUniqueOrThrow({ where: { id: expense.id, tenantId: actor.tenantId } });
  });

  // DM-003: reverse the journal (idempotent; the ledger sync catches up if this fails).
  await postExpenseQuietly(updated.id, { reason, actorId: actor.userId });
  return { expense: updated, changed: true };
}
