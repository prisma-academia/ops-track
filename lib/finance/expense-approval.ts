import { DomainError } from "@/lib/api/domain-error";
import { assertPeriodOpen } from "@/lib/finance/periods";
import { FinanceService } from "@/lib/finance/finance-service";
import type { ExpenseStatus } from "@/lib/generated/prisma/client";
import type { PermissionKey, TenantActor } from "@/lib/auth/permissions";
import { assertCanApprove } from "@/lib/auth/sod";
import { defineMachine, recordTransition } from "@/lib/state/machine";
import { getTenantPolicy } from "@/lib/tenant/policy";

/**
 * FIN-004 (L11): an expense is submitted (PENDING), then approved or rejected;
 * a rejected one can be fixed and resubmitted. Approval posts the payment and
 * is final: it can't be flipped back (voiding with a reversing entry arrives
 * with the ledger, DM-002). Amounts at or above the tenant's policy threshold
 * need the owner. The approver is never the person who recorded it.
 */
export const expenseMachine = defineMachine<ExpenseStatus, "approve" | "reject" | "resubmit">("Expense", {
  approve: { from: ["PENDING"], to: "APPROVED", label: "Approve the expense" },
  reject: { from: ["PENDING"], to: "REJECTED", label: "Reject the expense" },
  resubmit: { from: ["REJECTED"], to: "PENDING", label: "Resubmit the expense" },
});
const ACTION_FOR: Record<ExpenseStatus, "approve" | "reject" | "resubmit"> = { APPROVED: "approve", REJECTED: "reject", PENDING: "resubmit" };

/**
 * Check a requested status change. Returns false when nothing changes (same
 * status: an edit of a pending expense, or a repeated approval), true when the
 * caller should apply it.
 */
export async function assertExpenseDecision(
  actor: TenantActor,
  expense: { status: ExpenseStatus; amount: unknown; recordedById: string; tenantId: string },
  target: ExpenseStatus,
  permission: PermissionKey,
): Promise<boolean> {
  if (target === expense.status) return false;
  expenseMachine.next(expense.status, ACTION_FOR[target]);
  if (target === "PENDING") return true; // resubmission by whoever can write expenses
  assertCanApprove({ actor, permission, recordedById: expense.recordedById, what: "an expense" });
  if (target === "APPROVED") {
    const policy = await getTenantPolicy(expense.tenantId);
    const limit = policy.approvals.expenseAmount;
    if (limit > 0 && Number(expense.amount) >= limit && !actor.isOwner) {
      throw new DomainError(403, "owner_approval_required", `Expenses of ₦${limit.toLocaleString("en-NG")} or more need the owner's approval.`);
    }
  }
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
  const expense = await db.expense.findUnique({ where: { id: params.expenseId } });
  if (!expense || expense.tenantId !== params.tenantId) {
    throw new DomainError(404, "not_found", "Expense record not found.");
  }

  if (expense.status === "APPROVED" && params.status === "APPROVED") {
    return expense;
  }
  if (expense.status === "APPROVED") {
    throw new DomainError(409, "invalid_transition", "This expense is approved and paid; it can't be changed.");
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
  }

  return updated;
}
