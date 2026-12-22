import { Prisma } from "@/lib/generated/prisma/client";
import { StockMovementService } from "@/lib/inventory/stock-movement-service";

const ZERO = new Prisma.Decimal(0);

function maxZero(value: Prisma.Decimal) {
  return value.lt(ZERO) ? ZERO : value;
}

/**
 * Rebuild tank stock from the last physical dip, plus waybill drops and
 * shift sales that happened after that dip.
 *
 * Sales reports must not be subtracted here: dipping already set the tank
 * to the stick reading, so subtracting sales again is what produced
 * negative currentLiters.
 */
// Extended tenant Prisma client is not assignable to Prisma.TransactionClient.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type InventoryTx = any;

export async function reconcileTankCurrentLiters(
  tx: InventoryTx,
  tankId: string
) {
  const lastSession = await tx.dippingSession.findFirst({
    where: { tankId },
    orderBy: { openedAt: "desc" },
    include: { closings: { orderBy: { recordedAt: "desc" }, take: 1 } },
  });

  if (!lastSession) {
    const tank = await tx.tank.findUniqueOrThrow({
      where: { id: tankId },
      select: { currentLiters: true },
    });
    const next = maxZero(new Prisma.Decimal(tank.currentLiters));
    await StockMovementService.setTankLevel(tx, { tankId, target: next, referenceType: "Reconcile", notes: "Negative book reset to 0" });
    return next;
  }

  const lastClosing = lastSession.closings[0];
  let liters = lastClosing
    ? new Prisma.Decimal(lastClosing.closingLiters)
    : new Prisma.Decimal(lastSession.openingLiters);
  const since = lastClosing ? lastClosing.recordedAt : lastSession.openedAt;

  const deliveries = await tx.waybillDipping.findMany({
    where: {
      tankId,
      createdAt: { gt: since },
      afterLiters: { not: null },
    },
  });

  for (const dip of deliveries) {
    if (dip.afterLiters == null) continue;
    liters = liters.plus(dip.afterLiters.minus(dip.beforeLiters));
  }



  const next = maxZero(liters);

  await StockMovementService.setTankLevel(tx, { tankId, target: next, referenceType: "Reconcile", referenceId: lastSession.id, notes: "Rebuilt from the last dip plus deliveries since" });

  return next;
}

export async function reconcileNegativeTanks(
  tx: InventoryTx,
  tankIds: string[]
) {
  if (tankIds.length === 0) return;

  const negative = await tx.tank.findMany({
    where: { id: { in: tankIds }, currentLiters: { lt: 0 } },
    select: { id: true },
  });

  for (const tank of negative) {
    await reconcileTankCurrentLiters(tx, tank.id);
  }
}
