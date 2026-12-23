import { Prisma, type ProductType } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";
import { StockMovementService } from "@/lib/inventory/stock-movement-service";
import { TICKET_INCLUDE } from "@/lib/tickets/includes";
import type { TenantScope } from "./scope";

/**
 * ARCH-003: one station's set-up and records as the station screens read
 * them: staff, tanks, pumps, prices, tickets, stock movements, waybill
 * allocations, cash, expenses, daily stock reports and shift logs.
 */
export type TankCreateInput = {
  name: string;
  productType: ProductType;
  capacity: number;
  initialLiters: number;
  waterLevel?: number | null;
  temperature?: number | null;
};

export type TankUpdateInput = {
  name?: string;
  productType?: ProductType;
  capacity?: number;
  currentLiters?: number;
  waterLevel?: number | null;
  temperature?: number | null;
};

export type StockReportInput = {
  reportDate: Date;
  openingStockPms: number;
  openingStockAgo: number;
  openingStockDpk: number;
  soldPms: number;
  soldAgo: number;
  soldDpk: number;
  dippings: { tankId: string; shift: "MORNING" | "EVENING"; dippingLiters: number }[];
};

const transportInclude = { include: { transporter: true, truck: true, driver: true } } as const;

const allocationInclude = {
  delivery: { include: { transport: transportInclude } },
  waybill: {
    include: {
      recordedBy: { select: { firstName: true, lastName: true } },
      allocations: { include: { delivery: { include: { transport: transportInclude } } } },
    },
  },
} satisfies Prisma.WaybillAllocationInclude;

const shiftInclude = {
  nozzle: { include: { pump: { include: { tank: true } } } },
  attendant: { select: { id: true, email: true, firstName: true, lastName: true } },
  reconciledBy: { select: { id: true, email: true, firstName: true, lastName: true } },
} satisfies Prisma.ShiftLogInclude;

export function stationAssetsRepo(scope: TenantScope) {
  const { db, tenantId } = scope;

  /** The station in this workspace, or a 404. */
  const requireStation = async (stationId: string) => {
    const station = await db.station.findUnique({ where: { id: stationId } });
    if (!station || station.tenantId !== tenantId) throw new DomainError(404, "not_found", "Station not found.");
    return station;
  };

  return {
    requireStation,

    /** Staff assigned to the station, by first name. */
    staff(stationId: string) {
      return db.tenantUser.findMany({
        where: { tenantId, stations: { some: { id: stationId } } },
        select: { id: true, firstName: true, lastName: true, email: true },
        orderBy: { firstName: "asc" },
      });
    },

    // Tickets

    tickets(stationId: string) {
      return db.ticket.findMany({ where: { stationId, tenantId }, orderBy: { createdAt: "desc" }, include: TICKET_INCLUDE });
    },

    async ticket(stationId: string, ticketId: string) {
      const ticket = await db.ticket.findUnique({ where: { id: ticketId }, include: TICKET_INCLUDE });
      if (!ticket || ticket.tenantId !== tenantId || ticket.stationId !== stationId) throw new DomainError(404, "not_found", "Ticket not found.");
      return ticket;
    },

    // Prices, pumps, tanks

    prices(stationId: string) {
      return db.priceControl.findMany({ where: { stationId, tenantId }, orderBy: { effectiveFrom: "desc" } });
    },

    pumps(stationId: string) {
      return db.pump.findMany({
        where: { stationId, tenantId },
        include: { tank: { select: { id: true, name: true, productType: true } }, nozzles: true },
        orderBy: { name: "asc" },
      });
    },

    async createPump(stationId: string, input: { name: string; tankId: string; nozzles: { name: string }[] }) {
      // The tank must be one of this station's.
      const tank = await db.tank.findUnique({ where: { id: input.tankId } });
      if (!tank || tank.tenantId !== tenantId || tank.stationId !== stationId) throw new DomainError(400, "invalid_tank", "Tank does not belong to this station.");
      return db.pump.create({
        data: {
          tenantId,
          stationId,
          tankId: input.tankId,
          name: input.name,
          nozzles: { create: input.nozzles.map((n) => ({ tenantId, name: n.name })) },
        },
        include: { nozzles: true, tank: true },
      });
    },

    tanks(stationId: string) {
      return db.tank.findMany({
        where: { stationId, tenantId },
        include: { _count: { select: { pumps: true, dippings: true } } },
        orderBy: { name: "asc" },
      });
    },

    /** Call inside `inTenantTransaction`: the tank and its opening balance commit together. */
    async createTank(stationId: string, input: TankCreateInput, recordedById: string) {
      const createdTank = await db.tank.create({
        data: {
          tenantId,
          stationId,
          name: input.name,
          productType: input.productType,
          capacity: input.capacity,
          currentLiters: input.initialLiters,
          waterLevel: input.waterLevel ?? null,
          temperature: input.temperature ?? null,
        },
      });
      if (input.initialLiters > 0) {
        await db.stockMovement.create({
          data: {
            tenantId,
            stationId,
            tankId: createdTank.id,
            movementType: "OPENING_BALANCE",
            affectsBook: true,
            productType: input.productType,
            quantity: new Prisma.Decimal(input.initialLiters),
            balanceAfter: new Prisma.Decimal(input.initialLiters),
            referenceType: "TankCreation",
            notes: "Initial fuel volume upon tank onboarding",
            recordedById,
          },
        });
      }
      return createdTank;
    },

    /** The tank with what decides whether its product and level may still be edited by hand. */
    async tankForEdit(stationId: string, tankId: string) {
      const existing = await db.tank.findUnique({
        where: { id: tankId },
        include: {
          _count: { select: { dippings: true, waybillDippings: true, pumps: true, stockMovements: true } },
          stockMovements: { where: { movementType: { not: "OPENING_BALANCE" } }, take: 1, select: { id: true } },
        },
      });
      if (!existing || existing.tenantId !== tenantId || existing.stationId !== stationId) throw new DomainError(404, "not_found", "Tank not found.");
      return existing;
    },

    /**
     * Call inside `inTenantTransaction`. DM-005: the ledger is append-only, so
     * a corrected level is a new adjustment, not an edit.
     */
    async updateTank(tankId: string, currentLiters: number, body: TankUpdateInput, recordedById: string) {
      if (body.currentLiters !== undefined && body.currentLiters !== currentLiters) {
        await StockMovementService.setTankLevel(db as never, { tankId, target: body.currentLiters, referenceType: "ManualAdjustment", recordedById, notes: "Stock corrected via tank details" });
      }
      return db.tank.update({
        where: { id: tankId },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.productType !== undefined ? { productType: body.productType } : {}),
          ...(body.capacity !== undefined ? { capacity: body.capacity } : {}),
          ...(body.waterLevel !== undefined ? { waterLevel: body.waterLevel } : {}),
          ...(body.temperature !== undefined ? { temperature: body.temperature } : {}),
        },
      });
    },

    /** A tank's stock movements, newest first, one page (?search= on the notes). */
    async stockMovements(stationId: string, tankId: string, page: { take: number; skip: number }, search?: string) {
      const where = {
        tankId,
        stationId,
        tenantId,
        ...(search && { OR: [{ notes: { contains: search, mode: "insensitive" as const } }] }),
      };
      const [items, totalItems] = await Promise.all([
        db.stockMovement.findMany({
          where,
          orderBy: { recordedAt: "desc" },
          skip: page.skip,
          take: page.take,
          include: {
            station: { select: { name: true } },
            tank: { select: { name: true, productType: true } },
            recordedBy: { select: { firstName: true, lastName: true } },
          },
        }),
        db.stockMovement.count({ where }),
      ]);
      return { items, totalItems };
    },

    // Waybills

    async waybillAllocationsPage(stationId: string, page: { take: number; skip: number }) {
      const where = { stationId, tenantId };
      const [totalCount, rows] = await Promise.all([
        db.waybillAllocation.count({ where }),
        db.waybillAllocation.findMany({ where, orderBy: { createdAt: "desc" }, take: page.take, skip: page.skip, include: allocationInclude }),
      ]);
      return { totalCount, rows };
    },

    waybillAllocations(stationId: string) {
      return db.waybillAllocation.findMany({ where: { stationId, tenantId }, orderBy: { createdAt: "desc" }, include: allocationInclude });
    },

    // Cash

    cashMovements(stationId: string) {
      return db.cashMovement.findMany({
        where: { tenantId, stationId },
        orderBy: { occurredAt: "desc" },
        take: 50,
        include: {
          bankAccount: { select: { bankName: true, accountName: true } },
          recordedBy: { select: { firstName: true, lastName: true, email: true } },
          decidedBy: { select: { firstName: true, lastName: true, email: true } },
        },
      });
    },

    stationBankAccounts() {
      return db.bankAccount.findMany({ where: { tenantId, scope: "STATION" }, select: { id: true, bankName: true, accountName: true, accountNumber: true }, orderBy: { bankName: "asc" } });
    },

    // Expenses

    async expensesPage(stationId: string, status: string | undefined, page: { take: number; skip: number }) {
      const where: Prisma.ExpenseWhereInput = { stationId, tenantId, ...(status ? { status: status as Prisma.ExpenseWhereInput["status"] } : {}) };
      const [totalCount, rows] = await Promise.all([
        db.expense.count({ where }),
        db.expense.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: page.take,
          skip: page.skip,
          include: { recordedBy: { select: { firstName: true, lastName: true } }, approvedBy: { select: { firstName: true, lastName: true } } },
        }),
      ]);
      return { totalCount, rows };
    },

    expenses(stationId: string, status: string | undefined) {
      return db.expense.findMany({ where: { stationId, tenantId, ...(status ? { status: status as Prisma.ExpenseWhereInput["status"] } : {}) }, orderBy: { createdAt: "desc" } });
    },

    createExpense(stationId: string, input: { amount: number; category: Prisma.ExpenseCreateInput["category"]; description: string; paymentMethod: Prisma.ExpenseCreateInput["paymentMethod"] }, recordedById: string) {
      return db.expense.create({
        data: { tenantId, stationId, context: "STATION", amount: input.amount, category: input.category, description: input.description, paymentMethod: input.paymentMethod, status: "PENDING", recordedById },
        include: { recordedBy: { select: { firstName: true, lastName: true } } },
      });
    },

    async requireExpense(stationId: string, expenseId: string) {
      const expense = await db.expense.findUnique({ where: { id: expenseId, tenantId, stationId } });
      if (!expense) throw new DomainError(404, "not_found", "Expense not found.");
      return expense;
    },

    expense(expenseId: string) {
      return db.expense.findUnique({ where: { id: expenseId } });
    },

    // Daily stock reports

    stockReports(stationId: string, page: { take: number; cursor: string | null }) {
      return db.dailyStockReport.findMany({
        where: { stationId, tenantId },
        orderBy: { reportDate: "desc" },
        take: page.take,
        ...(page.cursor ? { skip: 1, cursor: { id: page.cursor } } : {}),
        include: { tankDippings: { include: { tank: { select: { id: true, name: true, productType: true } } } } },
      });
    },

    async assertTanksAtStation(stationId: string, tankIds: string[]) {
      if (tankIds.length === 0) return;
      const tanks = await db.tank.findMany({ where: { id: { in: tankIds }, stationId, tenantId } });
      if (tanks.length !== new Set(tankIds).size) {
        throw new DomainError(400, "invalid_tanks", "One or more dippings contain tanks that do not exist or belong to another station.");
      }
    },

    /** Call inside `inTenantTransaction`: the report and its tank dippings commit together. */
    async createStockReport(stationId: string, body: StockReportInput) {
      const report = await db.dailyStockReport.create({
        data: {
          tenantId,
          stationId,
          reportDate: body.reportDate,
          openingStockPms: body.openingStockPms,
          openingStockAgo: body.openingStockAgo,
          openingStockDpk: body.openingStockDpk,
          soldPms: body.soldPms,
          soldAgo: body.soldAgo,
          soldDpk: body.soldDpk,
        },
      });
      const dippingsData = body.dippings.map((d) => ({ tenantId, dailyStockReportId: report.id, tankId: d.tankId, shift: d.shift, dippingLiters: d.dippingLiters }));
      if (dippingsData.length > 0) await db.tankDipping.createMany({ data: dippingsData });
      return db.dailyStockReport.findUnique({ where: { id: report.id }, include: { tankDippings: true } });
    },

    // Shift logs

    async shiftLogsPage(stationId: string, page: { take: number; skip: number }) {
      const where = { tenantId, nozzle: { pump: { stationId } } };
      const [totalCount, rows] = await Promise.all([
        db.shiftLog.count({ where }),
        db.shiftLog.findMany({ where, orderBy: { shiftDate: "desc" }, take: page.take, skip: page.skip, include: shiftInclude }),
      ]);
      return { totalCount, rows };
    },

    shiftLogs(stationId: string, page: { take: number; cursor: string | null }) {
      return db.shiftLog.findMany({
        where: { tenantId, nozzle: { pump: { stationId } } },
        orderBy: { shiftDate: "desc" },
        take: page.take,
        ...(page.cursor ? { skip: 1, cursor: { id: page.cursor } } : {}),
        include: shiftInclude,
      });
    },
  };
}

export type StationAssetsRepo = ReturnType<typeof stationAssetsRepo>;
