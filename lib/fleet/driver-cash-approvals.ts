import type { ExceptionSeverity, TripCashSettleMethod } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { dueAtFor } from "@/lib/exceptions/rules";

/**
 * Q12 follow-up (FLT-010): driver cash settlements waiting for a second
 * person, as rows in the shared inbox (source `driver_cash_approval`, next to
 * trip incidents, expiring documents and receipt shortages). Read-only: the
 * approval itself stays on the trip page's Driver cash card, which checks the
 * approval rules again (`trip_cash.approve`).
 */

const METHOD_LABEL: Record<TripCashSettleMethod, string> = { CASH: "cash", TRANSFER: "transfer", SALARY_DEDUCTION: "salary deduction", WRITE_OFF: "write-off" };

const naira = (n: number) => `₦${Math.abs(n).toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;

export type DriverCashApprovalRow = {
  id: string;
  source: "driver_cash_approval";
  title: string;
  kind: string;
  severity: ExceptionSeverity;
  dueAt: Date;
  overdue: boolean;
  where: string;
  href: string;
  createdAt: Date;
  /** The settler can't approve their own settlement (maker ≠ checker). */
  settledById: string;
};

/** Pure: one inbox row for a pending settlement. */
export function driverCashApprovalRow(
  s: { id: string; transportId: string; balance: number; method: TripCashSettleMethod; settledAt: Date; settledById: string; driver: string; destination: string },
  now: Date,
): DriverCashApprovalRow {
  // A write-off loses the money outright, so it is the more urgent one.
  const severity: ExceptionSeverity = s.method === "WRITE_OFF" ? "HIGH" : "MEDIUM";
  const dueAt = dueAtFor(severity, s.settledAt);
  const direction = s.balance > 0 ? "to hand back" : s.balance < 0 ? "owed to the driver" : "even";
  return {
    id: `driver_cash:${s.id}`,
    source: "driver_cash_approval",
    title: `${s.driver}: ${naira(s.balance)} ${direction}, settled by ${METHOD_LABEL[s.method]} (trip to ${s.destination})`,
    kind: "Driver cash approval",
    severity,
    dueAt,
    overdue: dueAt < now,
    where: s.driver,
    href: `/admin/fleet/transports/${s.transportId}`,
    createdAt: s.settledAt,
    settledById: s.settledById,
  };
}

export async function pendingDriverCashApprovals(tenantId: string, now = new Date()): Promise<DriverCashApprovalRow[]> {
  const rows = await prisma.tripCashSettlement.findMany({
    where: { tenantId, status: "PENDING_APPROVAL" },
    orderBy: { settledAt: "asc" },
    take: 500,
    select: {
      id: true,
      transportId: true,
      balance: true,
      method: true,
      settledAt: true,
      settledById: true,
      transport: { select: { destination: true, oneTimeDriverName: true, driver: { select: { firstName: true, lastName: true } } } },
    },
  });
  return rows.map((r) =>
    driverCashApprovalRow(
      {
        id: r.id,
        transportId: r.transportId,
        balance: Number(r.balance),
        method: r.method,
        settledAt: r.settledAt,
        settledById: r.settledById,
        driver: [r.transport.driver?.firstName, r.transport.driver?.lastName].filter(Boolean).join(" ") || r.transport.oneTimeDriverName || "Driver",
        destination: r.transport.destination,
      },
      now,
    ),
  );
}
