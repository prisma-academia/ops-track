import type { AccountingPeriodStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { TenantActor } from "@/lib/auth/permissions";
import { todayIn, zonedDayStart } from "@/lib/reports/date-range";
import { defineMachine, recordTransition } from "@/lib/state/machine";
import { getTenantPolicy } from "@/lib/tenant/policy";

/**
 * FIN-005 (L17): month-end close. A month is OPEN until finance soft-closes it
 * to work the checklist; it can only be CLOSED once every check passes. A
 * closed month locks every record dated in it (station-day records and
 * expense decisions); the owner can reopen it with a reason. No row = OPEN.
 */
export type PeriodAction = "start_close" | "cancel_close" | "close" | "reopen";
export const periodMachine = defineMachine<AccountingPeriodStatus, PeriodAction>("AccountingPeriod", {
  start_close: { from: ["OPEN", "REOPENED"], to: "SOFT_CLOSED", label: "Start the close" },
  cancel_close: { from: ["SOFT_CLOSED"], to: "OPEN", label: "Cancel the close" },
  close: { from: ["SOFT_CLOSED", "REOPENED"], to: "CLOSED", label: "Close the month" },
  reopen: { from: ["CLOSED"], to: "REOPENED", label: "Reopen the month" },
});

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const periodOf = (at: Date, timeZone: string) => todayIn(timeZone, at).slice(0, 7);
export function nextPeriod(period: string) {
  const [y, m] = period.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}
/** [start, end) of a month in the tenant's time zone. */
export const periodWindow = (period: string, timeZone: string) => ({
  start: zonedDayStart(`${period}-01`, timeZone),
  end: zonedDayStart(`${nextPeriod(period)}-01`, timeZone),
});

export type CheckItem = { key: string; label: string; open: number; href: string };

/** What still stands between this month and a clean close. */
export async function periodChecklist(tenantId: string, period: string, timeZone: string): Promise<CheckItem[]> {
  const { start, end } = periodWindow(period, timeZone);
  const monthDates = { gte: new Date(`${period}-01T00:00:00Z`), lt: new Date(`${nextPeriod(period)}-01T00:00:00Z`) };
  const [days, trips, expenses, cash, bank] = await Promise.all([
    prisma.stationDay.count({ where: { tenantId, businessDate: monthDates, status: { notIn: ["APPROVED", "LOCKED"] } } }),
    prisma.transport.count({ where: { tenantId, status: "IN_TRANSIT", createdAt: { gte: start, lt: end } } }),
    prisma.expense.count({ where: { tenantId, status: "PENDING", createdAt: { gte: start, lt: end } } }),
    prisma.cashMovement.count({ where: { tenantId, status: "RECORDED", occurredAt: { gte: start, lt: end } } }),
    // FIN-007: every imported statement line dated in the month is matched, explained or set aside.
    prisma.bankStatementLine.count({ where: { tenantId, status: "UNMATCHED", valueDate: monthDates } }),
  ]);
  return [
    { key: "station_days", label: "Station days approved", open: days, href: "/admin/command/approvals" },
    { key: "trips", label: "Trips settled (none still in transit)", open: trips, href: "/admin/fleet/transports" },
    { key: "expenses", label: "Expenses decided", open: expenses, href: "/admin/finance/expenses" },
    { key: "cash", label: "Cash drops and lodgements confirmed", open: cash, href: "/admin/station" },
    { key: "bank", label: "Bank statements reconciled", open: bank, href: "/admin/finance/bank-reconciliation" },
  ];
}

type Lookup = Pick<typeof prisma, "accountingPeriod">;

/** 409 period_closed when the moment falls in a closed month. */
export async function assertPeriodOpen(tenantId: string, at: Date | string, db: Lookup = prisma) {
  const policy = await getTenantPolicy(tenantId);
  const period = typeof at === "string" ? at.slice(0, 7) : periodOf(at, policy.timezone);
  const row = await db.accountingPeriod.findUnique({ where: { tenantId_period: { tenantId, period } }, select: { status: true } });
  if (row?.status === "CLOSED") {
    throw new DomainError(409, "period_closed", `${period} is closed for accounting. Record the correction in the current month, or ask the owner to reopen ${period}.`);
  }
}

export async function periodState(tenantId: string, period: string) {
  if (!PERIOD_RE.test(period)) throw new DomainError(400, "validation_error", "Use a month like 2026-11.");
  const policy = await getTenantPolicy(tenantId);
  const row = await prisma.accountingPeriod.findUnique({ where: { tenantId_period: { tenantId, period } } });
  const checklist = await periodChecklist(tenantId, period, policy.timezone);
  const status = row?.status ?? "OPEN";
  const ended = period < periodOf(new Date(), policy.timezone);
  return { period, status, ended, version: row?.version ?? 0, closedAt: row?.closedAt ?? null, reopenReason: row?.reopenReason ?? null, checklist, ready: checklist.every((c) => c.open === 0), allowed: ended ? periodMachine.allowed(status) : [] };
}

export async function actOnPeriod(actor: TenantActor, period: string, action: PeriodAction, input: { reason?: string; version?: number } = {}) {
  if (!actor.isOwner) throw new DomainError(403, "forbidden", "Only the workspace owner can close or reopen a month.");
  const state = await periodState(actor.tenantId, period);
  if (!state.ended) throw new DomainError(409, "period_not_ended", `${period} hasn't ended yet.`);
  if (input.version !== undefined && input.version !== state.version) throw new DomainError(409, "stale_version", "Someone else changed this month. Reload and try again.");
  const to = periodMachine.next(state.status, action);
  if (to === "CLOSED" && !state.ready) {
    const left = state.checklist.filter((c) => c.open > 0).map((c) => `${c.label.toLowerCase()} (${c.open} open)`);
    throw new DomainError(409, "checklist_incomplete", `Finish the checklist first: ${left.join("; ")}.`);
  }
  const reason = input.reason?.trim();
  if (action === "reopen" && (!reason || reason.length < 5)) throw new DomainError(400, "validation_error", "Give a reason for reopening the month.");
  const now = new Date();
  const data = {
    status: to,
    version: { increment: 1 },
    ...(to === "CLOSED" ? { closedAt: now, closedById: actor.userId, checklist: state.checklist as object } : {}),
    ...(action === "reopen" ? { reopenReason: reason } : {}),
  };
  return prisma.$transaction(async (tx) => {
    const row = await tx.accountingPeriod.upsert({
      where: { tenantId_period: { tenantId: actor.tenantId, period } },
      create: { tenantId: actor.tenantId, period, ...data, version: 1 },
      update: data,
    });
    await recordTransition(tx, { tenantId: actor.tenantId, aggregateType: "AccountingPeriod", aggregateId: row.id, action, fromState: state.status, toState: to, actorId: actor.userId, reason: reason ?? null });
    return row;
  });
}
