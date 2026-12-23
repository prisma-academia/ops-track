import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { money } from "@/lib/shared/money";
import { postEvent } from "./events";
import { expensePaid } from "./posting-rules";

/**
 * DM-003 wiring: an approved expense is paid, so it posts once (operating
 * expense against cash or bank, on the station when there is one). Approved
 * expenses can't change, so there's nothing to reverse. Idempotent.
 */
export async function syncExpense(expenseId: string) {
  const e = await prisma.expense.findUnique({ where: { id: expenseId }, select: { id: true, tenantId: true, status: true, amount: true, paymentMethod: true, stationId: true, description: true, createdAt: true, approvedById: true } });
  if (!e || e.status !== "APPROVED" || !money(String(e.amount)).gt(0)) return null;
  const policy = await getTenantPolicy(e.tenantId);
  return postEvent(
    expensePaid({ amount: String(e.amount), paidFrom: e.paymentMethod === "CASH" ? "cash" : "bank", stationId: e.stationId, memo: e.description?.slice(0, 200) ?? null }),
    { tenantId: e.tenantId, businessDate: businessDateOf(e.createdAt, policy.timezone), idempotencyKey: `expense:${e.id}`, sourceId: e.id, createdById: e.approvedById },
  );
}

/** After approval: post, but never fail the approval over it (the sync command catches up). */
export async function postExpenseQuietly(expenseId: string) {
  try {
    await syncExpense(expenseId);
  } catch (err) {
    logger.error({ err, expenseId }, "ledger_expense_post_failed");
  }
}
