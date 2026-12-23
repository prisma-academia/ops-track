import { z } from "zod";
import { StockMovementService } from "@/lib/inventory/stock-movement-service";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hasPermission, PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { findPriceAt, pricesMatch } from "@/lib/pricing/current-price";
import { isPriceAdmin, setPriceInline } from "@/lib/pricing/price-service";
import { volumesFromDip } from "@/lib/station/strapping-service";
import { recordReading } from "@/lib/station/tank-readings";
import { getTenantPolicy } from "@/lib/tenant/policy";

export const RecordDipInput = z
  .object({
    tankId: z.string().min(1),
    /** Litres, or (STN-002) the dip in cm with the tank's strapping chart. */
    dippingLiters: z.coerce.number().nonnegative().optional(),
    dipCm: z.coerce.number().nonnegative().max(2000).optional(),
    waterCm: z.coerce.number().nonnegative().max(2000).optional(),
    temperatureC: z.coerce.number().min(-10).max(60).optional(),
    dippingType: z.enum(["OPENING", "CLOSING"]).optional(),
    reason: z.string().min(1),
    pricePerLiter: z.coerce.number().positive().optional(),
  })
  .refine((b) => b.dippingLiters !== undefined || b.dipCm !== undefined, { message: "Enter the dip in litres or in centimetres.", path: ["dippingLiters"] });
export type RecordDip = z.infer<typeof RecordDipInput>;

/**
 * Record a tank dip and set the book to it (DM-005, through the stock
 * ledger). Shared by the dippings route and offline sync (ARCH-009). The
 * caller writes the audit row from the returned details.
 */
export async function recordDip(actor: TenantActor, stationId: string, body: RecordDip) {
  if (!hasPermission(actor, PERMISSIONS.TENANT_DIPPINGS_WRITE.key)) throw new DomainError(403, "forbidden", "You don't have permission to do that.");

  // Resolve dippingType and reason for backward compatibility
  let resolvedDippingType = body.dippingType;
  let resolvedReason = body.reason;
  if (!resolvedDippingType) {
    if (body.reason === "OPENING_DIP") {
      resolvedDippingType = "OPENING";
      resolvedReason = "ROUTINE";
    } else if (body.reason === "CLOSING_DIP") {
      resolvedDippingType = "CLOSING";
      resolvedReason = "ROUTINE";
    }
  }

  const station = await prisma.station.findUnique({ where: { id: stationId } });
  if (!station || station.tenantId !== actor.tenantId) throw new DomainError(404, "not_found", "Station not found.");

  const tank = await prisma.tank.findUnique({ where: { id: body.tankId } });
  if (!tank || tank.stationId !== stationId || tank.tenantId !== actor.tenantId) throw new DomainError(404, "not_found", "Tank not found.");

  // STN-002: a dip in cm becomes litres through the tank's strapping chart (water removed); the book holds those litres.
  const measured =
    body.dipCm !== undefined
      ? await volumesFromDip({ tenantId: actor.tenantId, tankId: tank.id, product: tank.productType, dipCm: body.dipCm, waterCm: body.waterCm, temperatureC: body.temperatureC })
      : null;
  const dippingLiters = measured ? measured.netLiters : body.dippingLiters!;

  // No active shifts on nozzles connected to this tank.
  const activeShifts = await prisma.shiftLog.findMany({
    where: { closingMeter: null, nozzle: { pump: { tankId: body.tankId } } },
    include: { nozzle: { include: { pump: true } }, attendant: { select: { firstName: true, lastName: true } } },
  });
  if (activeShifts.length > 0) {
    const activeDetails = activeShifts.map((s) => `${s.nozzle.pump.name} - ${s.nozzle.name} (${s.attendant.firstName ?? ""} ${s.attendant.lastName ?? ""})`).join(", ");
    throw new DomainError(400, "active_shifts_running", `Cannot record dipping: Active shifts must be closed first on nozzles connected to this tank: ${activeDetails}.`);
  }

  // Block dipping if there are unapproved sales logs for this tank's product type
  const pendingSales = await prisma.salesLog.findFirst({
    where: { stationId, tenantId: actor.tenantId, productType: tank.productType, status: { notIn: ["APPROVED", "REJECTED"] } },
  });
  if (pendingSales) {
    throw new DomainError(
      400,
      "pending_sales_exists",
      "Cannot record dipping: There are unapproved sales for this product type. Please approve or reject pending sales first to ensure accurate stock reconciliation.",
    );
  }

  // Validate opening and closing window rules for today
  if (resolvedDippingType) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const latestDipToday = await prisma.tankDipping.findFirst({
      where: { tankId: body.tankId, recordedAt: { gte: today, lt: tomorrow } },
      orderBy: { recordedAt: "desc" },
    });
    const isCurrentlyOpen = !!latestDipToday && (latestDipToday.dippingType === "OPENING" || latestDipToday.reason === "OPENING_DIP");
    if (resolvedDippingType === "OPENING" && isCurrentlyOpen) {
      throw new DomainError(400, "unclosed_opening_exists", "An unclosed Opening dip already exists for this tank today. Please record a Closing dip first.");
    }
    if (resolvedDippingType === "CLOSING" && !isCurrentlyOpen) {
      throw new DomainError(400, "missing_opening_dip", "No active Opening dip found for this tank today. Record an Opening dip first before recording a Closing dip.");
    }
  }

  // PRC-001: a price on a dip is only a price change when it differs, and only a price admin may make it.
  let priceUpdated = false;
  if (body.pricePerLiter !== undefined) {
    const current = await findPriceAt(prisma, { tenantId: actor.tenantId, stationId, productType: tank.productType });
    if (!current || !pricesMatch(current.pricePerLiter, body.pricePerLiter)) {
      if (!isPriceAdmin(actor)) {
        throw new DomainError(
          409,
          current ? "price_changed" : "price_control_missing",
          current
            ? `The price for ${tank.productType} is ₦${current.pricePerLiter.toLocaleString("en-NG")}/L. Ask a manager to change it in Price Control.`
            : `No selling price is configured for ${tank.productType} at this station. Ask a manager to set it in Price Control.`,
        );
      }
      await setPriceInline(actor, { stationId, productType: tank.productType, pricePerLiter: body.pricePerLiter }, "DIPPING", prisma);
      priceUpdated = true;
    }
  }

  const { timezone } = await getTenantPolicy(actor.tenantId);
  const dipping = await prisma.$transaction(async (tx) => {
    // Validate capacity inside transaction to prevent race conditions
    const latestTank = await tx.tank.findUnique({ where: { id: body.tankId } });
    if (!latestTank) throw new DomainError(404, "not_found", "Tank not found.");
    if (dippingLiters > Number(latestTank.capacity)) {
      throw new DomainError(
        400,
        "capacity_exceeded",
        `Dipping volume (${dippingLiters} L) would push tank "${latestTank.name}" to ${dippingLiters.toLocaleString()} L, exceeding capacity of ${Number(latestTank.capacity).toLocaleString()} L.`,
      );
    }
    const row = await tx.tankDipping.create({
      data: {
        tenantId: actor.tenantId,
        tankId: body.tankId,
        dippingType: resolvedDippingType ?? null,
        dippingLiters,
        ...(measured
          ? { dipCm: body.dipCm, waterCm: body.waterCm ?? null, waterLiters: measured.waterLiters, temperatureC: body.temperatureC ?? null, liters15: measured.liters15, strappingChartId: measured.chartId }
          : {}),
        reason: resolvedReason,
        recordedAt: new Date(),
      },
    });
    // Set the book to the physical dip (DM-005: through the stock ledger)
    await StockMovementService.setTankLevel(tx as never, { tankId: body.tankId, target: dippingLiters, referenceType: "Dipping", referenceId: row.id, recordedById: actor.userId });
    return row;
  });

  return {
    dipping,
    priceUpdated,
    auditAfter: {
      tankId: body.tankId,
      dippingLiters,
      ...(measured ? { dipCm: body.dipCm, liters15: measured.liters15, chartVersion: measured.chartVersion } : {}),
      reason: body.reason,
      priceUpdated,
    },
  };
}
