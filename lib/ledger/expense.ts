import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { money } from "@/lib/shared/money";
import { postEvent } from "./events";
import { reverseJournal } from "./post";
import { expensePaid } from "./posting-rules";

/**
 * DM-003 wiring: an approved expense is paid, so it posts once (operating
 * expense against cash or bank, on the station when there is one). FIN-004:
 * a voided expense has its journal reversed (dated the day of the void).
 * Idempotent either way: the ledger matches the expense as it is now.
 */
export async function syncExpense(expenseId: string, voidInfo?: { reason?: string; actorId?: string | null }) {
  const e = await prisma.expense.findUnique({ where: { id: expenseId }, select: { id: true, tenantId: true, status: true, amount: true, paymentMethod: true, stationId: true, description: true, createdAt: true, approvedById: true, voidReason: true, voidedById: true, voidedAt: true } });
  if (!e) return null;
  if (e.status === "VOIDED") {
    const live = await prisma.journal.findFirst({ where: { tenantId: e.tenantId, idempotencyKey: `expense:${e.id}`, status: "POSTED" }, select: { id: true } });
    if (!live) return null;
    const policy = await getTenantPolicy(e.tenantId);
    return reverseJournal({
      tenantId: e.tenantId,
      journalId: live.id,
      reason: `Expense voided: ${voidInfo?.reason ?? e.voidReason ?? "no reason recorded"}`.slice(0, 500),
      createdById: voidInfo?.actorId ?? e.voidedById,
      businessDate: businessDateOf(e.voidedAt ?? new Date(), policy.timezone),
    });
  }
  if (e.status !== "APPROVED" || !money(String(e.amount)).gt(0)) return null;
  const policy = await getTenantPolicy(e.tenantId);
  return postEvent(
    expensePaid({ amount: String(e.amount), paidFrom: e.paymentMethod === "CASH" ? "cash" : "bank", stationId: e.stationId, memo: e.description?.slice(0, 200) ?? null }),
    { tenantId: e.tenantId, businessDate: businessDateOf(e.createdAt, policy.timezone), idempotencyKey: `expense:${e.id}`, sourceId: e.id, createdById: e.approvedById },
  );
}

/** After approval or a void: post (or reverse), but never fail the decision over it (the sync command catches up). */
export async function postExpenseQuietly(expenseId: string, voidInfo?: { reason?: string; actorId?: string | null }) {
  try {
    await syncExpense(expenseId, voidInfo);
  } catch (err) {
    logger.error({ err, expenseId }, "ledger_expense_post_failed");
  }
}
