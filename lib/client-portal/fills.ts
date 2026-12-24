import { prisma } from "@/lib/db/client";
import type { ClientFuelOrderStatus, Prisma } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";
import { businessDayWindow, parseBusinessDate } from "@/lib/shared/time";

/**
 * COM-004: the Fills section of the client portal (it replaces the old
 * dashboard "Fuel Dispenses" tab, which showed the latest 20 only). Every
 * fill of the account, newest first, paged, with filters for a period, one
 * vehicle and a status group. Tenant and client always come from the
 * signed-in actor.
 */

export const FILLS_PAGE_SIZE = 25;

/** Status groups the filter offers (plain words, not the enum). */
export const FILL_STATUS_GROUPS = {
  fuelled: ["DISPENSED"],
  waiting: ["PENDING_APPROVAL", "APPROVED"],
  stopped: ["CANCELLED", "VOIDED"],
} as const satisfies Record<string, readonly ClientFuelOrderStatus[]>;
export type FillStatusGroup = keyof typeof FILL_STATUS_GROUPS;

export const isFillStatusGroup = (v: unknown): v is FillStatusGroup => typeof v === "string" && v in FILL_STATUS_GROUPS;

export type FillFilter = { from?: string | null; to?: string | null; vehicleId?: string | null; status?: FillStatusGroup | null };

function where(tenantId: string, clientId: string, f: FillFilter, timeZone: string): Prisma.ClientFuelOrderWhereInput {
  const from = f.from ? parseBusinessDate(f.from) : null;
  const to = f.to ? parseBusinessDate(f.to) : null;
  if ((f.from && !from) || (f.to && !to)) throw new DomainError(400, "validation_error", "Use YYYY-MM-DD dates.");
  return {
    tenantId,
    clientId,
    ...(f.vehicleId ? { vehicleId: f.vehicleId } : {}),
    ...(f.status ? { status: { in: [...FILL_STATUS_GROUPS[f.status]] } } : {}),
    ...(from || to
      ? {
          createdAt: {
            ...(from ? { gte: businessDayWindow(from, timeZone).start } : {}),
            ...(to ? { lt: businessDayWindow(to, timeZone).end } : {}),
          },
        }
      : {}),
  };
}

export type FillRow = {
  id: string;
  at: string;
  status: ClientFuelOrderStatus;
  decisionNote: string | null;
  productType: string;
  liters: number;
  pricePerLiter: number;
  totalAmount: number;
  stationName: string | null;
  plateNumber: string | null;
  driverName: string | null;
  /** A receipt PDF exists (dispensed, or voided after). */
  hasReceipt: boolean;
};

export async function clientFills(input: { tenantId: string; clientId: string; page: number; filter: FillFilter; timeZone: string }) {
  const w = where(input.tenantId, input.clientId, input.filter, input.timeZone);
  const page = Math.max(1, Math.floor(input.page) || 1);
  const [total, rows, sums, vehicles] = await Promise.all([
    prisma.clientFuelOrder.count({ where: w }),
    prisma.clientFuelOrder.findMany({
      where: w,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * FILLS_PAGE_SIZE,
      take: FILLS_PAGE_SIZE,
      select: {
        id: true, createdAt: true, dispensedAt: true, status: true, decisionNote: true, productType: true, liters: true, pricePerLiter: true, totalAmount: true,
        station: { select: { name: true } }, vehicle: { select: { plateNumber: true } }, driver: { select: { fullName: true } },
      },
    }),
    // Totals count fuel that actually left the pump (a status filter of "stopped" totals nothing).
    input.filter.status && input.filter.status !== "fuelled"
      ? Promise.resolve({ _sum: { liters: null, totalAmount: null }, _count: { _all: 0 } })
      : prisma.clientFuelOrder.aggregate({ where: { ...w, status: "DISPENSED" }, _sum: { liters: true, totalAmount: true }, _count: { _all: true } }),
    prisma.clientVehicle.findMany({ where: { tenantId: input.tenantId, clientId: input.clientId }, select: { id: true, plateNumber: true, isActive: true }, orderBy: { plateNumber: "asc" } }),
  ]);
  const lines: FillRow[] = rows.map((o) => ({
    id: o.id,
    at: (o.dispensedAt ?? o.createdAt).toISOString(),
    status: o.status,
    decisionNote: o.decisionNote,
    productType: o.productType,
    liters: Number(o.liters),
    pricePerLiter: Number(o.pricePerLiter),
    totalAmount: Number(o.totalAmount),
    stationName: o.station?.name ?? null,
    plateNumber: o.vehicle?.plateNumber ?? null,
    driverName: o.driver?.fullName ?? null,
    hasReceipt: o.status === "DISPENSED" || o.status === "VOIDED",
  }));
  return {
    page,
    pages: Math.max(1, Math.ceil(total / FILLS_PAGE_SIZE)),
    total,
    lines,
    totals: { fills: sums._count._all, liters: Number(sums._sum.liters ?? 0), amount: Number(sums._sum.totalAmount ?? 0) },
    vehicles,
  };
}
