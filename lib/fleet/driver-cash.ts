import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { cashTotals } from "@/lib/fleet/trip-cash";

/**
 * FLT-010 follow-up: a driver's cash across trips. Per trip with cash lines:
 * advanced, spent, balance (> 0 the driver hands it back, < 0 the company
 * owes the driver), receipts missing, and how it was settled. The driver's
 * open balance is the sum over trips not settled yet; settled trips show the
 * balance frozen at settlement and how it was cleared (cash, transfer, from
 * or to pay, write-off). Figures only: nothing is posted to the ledger here.
 */

export type DriverCashTrip = {
  transportId: string;
  destination: string;
  tripStatus: string;
  dispatchedAt: string;
  advanced: number;
  spent: number;
  balance: number;
  missingReceipts: number;
  /** Q12: pending = waiting for a second person (still counted as open). */
  settled: { method: string; balance: number; settledAt: string; note: string | null; pending?: boolean } | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Pure: totals over the trips. */
export function driverCashSummary(trips: DriverCashTrip[]) {
  const open = trips.filter((t) => !t.settled || t.settled.pending);
  const settled = trips.filter((t) => t.settled && !t.settled.pending);
  const by = (m: string) => r2(settled.filter((t) => t.settled!.method === m).reduce((s, t) => s + t.settled!.balance, 0));
  return {
    trips: trips.length,
    advanced: r2(trips.reduce((s, t) => s + t.advanced, 0)),
    spent: r2(trips.reduce((s, t) => s + t.spent, 0)),
    /** Not settled yet: > 0 the driver holds company money; < 0 the company owes the driver. */
    openBalance: r2(open.reduce((s, t) => s + t.balance, 0)),
    openTrips: open.length,
    missingReceipts: open.reduce((s, t) => s + t.missingReceipts, 0),
    settledTrips: settled.length,
    writtenOff: by("WRITE_OFF"),
    throughPay: by("SALARY_DEDUCTION"),
  };
}

/** The driver's trips with cash lines, newest first (up to `limit`). */
export async function driverCashStatement(tenantId: string, driverId: string, opts: { limit?: number } = {}) {
  const driver = await prisma.driver.findFirst({ where: { id: driverId, tenantId }, select: { id: true, firstName: true, lastName: true } });
  if (!driver) throw new DomainError(404, "not_found", "Driver not found.");
  const trips = await prisma.transport.findMany({
    where: { tenantId, driverId, cashLines: { some: {} } },
    orderBy: { createdAt: "desc" },
    take: Math.min(500, opts.limit ?? 200),
    select: {
      id: true,
      destination: true,
      status: true,
      createdAt: true,
      cashLines: { select: { kind: true, amount: true, receiptRef: true, voidedAt: true } },
      cashSettlement: { select: { method: true, balance: true, settledAt: true, note: true, status: true } },
    },
  });
  const rows: DriverCashTrip[] = trips.map((t) => {
    const totals = cashTotals(t.cashLines.map((l) => ({ kind: l.kind, amount: Number(l.amount), receiptRef: l.receiptRef, voidedAt: l.voidedAt })));
    return {
      transportId: t.id,
      destination: t.destination,
      tripStatus: t.status,
      dispatchedAt: t.createdAt.toISOString(),
      advanced: totals.advanced,
      spent: totals.spent,
      balance: totals.balance,
      missingReceipts: totals.missingReceipts,
      settled: t.cashSettlement ? { method: t.cashSettlement.method, balance: Number(t.cashSettlement.balance), settledAt: t.cashSettlement.settledAt.toISOString(), note: t.cashSettlement.note, pending: t.cashSettlement.status === "PENDING_APPROVAL" } : null,
    };
  });
  return { driver: { id: driver.id, name: `${driver.firstName} ${driver.lastName}`.trim() }, trips: rows, summary: driverCashSummary(rows) };
}
export type DriverCashStatement = Awaited<ReturnType<typeof driverCashStatement>>;
