import { Prisma, StockMovementType, ProductType } from "@/lib/generated/prisma/client";

/**
 * Shared interface for creating a stock movement.
 */
export interface CreateStockMovementParams {
  tenantId: string;
  stationId: string;
  tankId: string;
  productType: ProductType;
  quantity: Prisma.Decimal | number | string;
  referenceId?: string;
  notes?: string;
  recordedById?: string;
  /**
   * INV-003: when the movement happened, if not now (a transfer sent or
   * received at a backdated time), so it lands on the same tank-sheet day as
   * the dip-interval arithmetic. Defaults to the time it is recorded.
   */
  recordedAt?: Date;
}

export interface ExecuteStockMovementOptions {
  /** When false, log the movement but leave tank.currentLiters unchanged. */
  applyToTank?: boolean;
}

/**
 * Creates a stock movement record AND updates the tank's current liters
 * in a single transaction.
 */
async function executeStockMovement(
  tx: Prisma.TransactionClient,
  type: StockMovementType,
  params: CreateStockMovementParams,
  referenceType: string,
  options?: ExecuteStockMovementOptions
) {
  const applyToTank = options?.applyToTank !== false;

  // 1. Get current tank balance
  const tank = await tx.tank.findFirstOrThrow({
    where: {
      id: params.tankId,
      tenantId: params.tenantId,
      stationId: params.stationId,
    },
    select: { id: true, currentLiters: true },
  });

  // 2. Calculate new balance. Treat a phantom negative book figure as 0 so a
  // delivery cannot be added onto a double-counted sales decrement.
  const quantity = new Prisma.Decimal(params.quantity);
  const starting = tank.currentLiters.lt(0) ? new Prisma.Decimal(0) : tank.currentLiters;
  let balanceAfter = starting.add(quantity);
  if (balanceAfter.lt(0)) {
    balanceAfter = new Prisma.Decimal(0);
  }

  // 3. Create the movement log. DM-005: a book-affecting row stores the change
  // actually applied (after clamping), so the book always equals the sum of
  // book-affecting quantities.
  const applied = applyToTank ? balanceAfter.minus(tank.currentLiters) : quantity;
  const clampedNote = applyToTank && !applied.eq(quantity) ? `Requested ${quantity.toString()} L; applied ${applied.toString()} L (book can't go below 0).` : null;
  const movement = await tx.stockMovement.create({
    data: {
      tenantId: params.tenantId,
      stationId: params.stationId,
      tankId: params.tankId,
      movementType: type,
      productType: params.productType,
      quantity: applied,
      balanceAfter: applyToTank ? balanceAfter : tank.currentLiters,
      affectsBook: applyToTank,
      referenceId: params.referenceId,
      referenceType: referenceType,
      notes: [params.notes, clampedNote].filter(Boolean).join(" ") || null,
      recordedById: params.recordedById,
      ...(params.recordedAt ? { recordedAt: params.recordedAt } : {}),
    },
  });

  // 4. Update the actual tank level
  if (applyToTank) {
    await tx.tank.update({
      where: { id: tank.id },
      data: {
        currentLiters: balanceAfter,
      },
    });
  }

  return movement;
}

/**
 * Service to manage Station Stock (Inventory).
 * All fuel additions or subtractions MUST go through these functions.
 */
export const StockMovementService = {
  
  async recordDeliveryDrop(tx: Prisma.TransactionClient, params: CreateStockMovementParams) {
    // Deliveries add to the tank
    return executeStockMovement(tx, StockMovementType.DELIVERY, {
      ...params,
      quantity: new Prisma.Decimal(params.quantity).abs(), // Ensure positive
    }, "Delivery");
  },

  async recordRetailSale(
    tx: Prisma.TransactionClient,
    params: CreateStockMovementParams,
    options?: ExecuteStockMovementOptions
  ) {
    // Sales reports are financial. Tank volume is already set by dipping (and
    // adjusted by shifts / waybills). Applying this decrement a second time
    // is what produced negative currentLiters.
    return executeStockMovement(tx, StockMovementType.SALE, {
      ...params,
      quantity: new Prisma.Decimal(params.quantity).abs().negated(), // Ensure negative
    }, "RetailSale", { applyToTank: options?.applyToTank ?? false });
  },

  async recordAdjustment(
    tx: Prisma.TransactionClient,
    params: CreateStockMovementParams,
    options?: ExecuteStockMovementOptions,
  ) {
    // Adjustments can be positive or negative
    return executeStockMovement(tx, StockMovementType.ADJUSTMENT, params, "Adjustment", options);
  },

  async recordLoss(tx: Prisma.TransactionClient, params: CreateStockMovementParams) {
    // Loss removes from the tank
    return executeStockMovement(tx, StockMovementType.LOSS, {
      ...params,
      quantity: new Prisma.Decimal(params.quantity).abs().negated(), // Ensure negative
    }, "Loss");
  },

  /**
   * INV-003: stock leaving for (negative) or arriving from (positive) another
   * station. Signed; `referenceType` says which leg ("StockTransferOut",
   * "StockTransferIn", "StockTransferReturn").
   */
  async recordTransfer(tx: Prisma.TransactionClient, params: CreateStockMovementParams, referenceType: string) {
    return executeStockMovement(tx, StockMovementType.TRANSFER, params, referenceType);
  },

  async recordOpeningBalance(tx: Prisma.TransactionClient, params: CreateStockMovementParams) {
    return executeStockMovement(tx, StockMovementType.OPENING_BALANCE, params, "OpeningBalance");
  },

  /**
   * DM-005: set a tank to an absolute level (a physical dip, a rebuild from
   * the last dip, a manual correction) by appending the difference as an
   * adjustment. The only way request code may change tank.currentLiters to a
   * level rather than by an amount.
   */
  async setTankLevel(
    tx: Prisma.TransactionClient,
    params: { tankId: string; target: Prisma.Decimal | number | string; referenceType: string; referenceId?: string; notes?: string; recordedById?: string },
  ) {
    const tank = await tx.tank.findUniqueOrThrow({ where: { id: params.tankId }, select: { tenantId: true, stationId: true, productType: true, currentLiters: true } });
    const target = new Prisma.Decimal(params.target);
    const delta = target.minus(tank.currentLiters);
    if (delta.eq(0)) return null;
    return executeStockMovement(
      tx,
      StockMovementType.ADJUSTMENT,
      { tenantId: tank.tenantId, stationId: tank.stationId, tankId: params.tankId, productType: tank.productType, quantity: delta, referenceId: params.referenceId, notes: params.notes, recordedById: params.recordedById },
      params.referenceType,
    );
  },
};

/** DM-005: book stock of a tank = Σ book-affecting movements. */
export async function bookStock(db: Pick<Prisma.TransactionClient, "stockMovement">, tankId: string) {
  const agg = await db.stockMovement.aggregate({ where: { tankId, affectsBook: true }, _sum: { quantity: true } });
  return agg._sum.quantity ?? new Prisma.Decimal(0);
}
