import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/auth/permissions";
import { pricesMatch, requirePriceAt } from "@/lib/pricing/current-price";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { idempotent } from "@/lib/api/idempotency";

const DispenseSchema = z.object({
  stationId: z.string().min(1),
  clientId: z.string().min(1),
  vehicleId: z.string().min(1),
  driverId: z.string().min(1),
  productType: z.enum(["PMS", "AGO", "DPK", "LPG"]),
  liters: z.number().positive(),
  /** Ignored for pricing (SEC-008); kept so older clients still validate. */
  pricePerLiter: z.number().positive().optional(),
  odometerReading: z.number().nonnegative().optional().nullable(),
  driverPhotoUrl: z.string().optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
});

export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor(PERMISSIONS.TENANT_CLIENTS_READ.key);
    const url = new URL(request.url);
    const stationId = url.searchParams.get("stationId");

    const where: any = { tenantId: actor.tenantId };
    if (stationId) where.stationId = stationId;

    const orders = await prisma.clientFuelOrder.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 50,
      include: {
        client: {
          select: {
            id: true,
            companyName: true,
            email: true,
            phone: true,
            billingModel: true,
          },
        },
        vehicle: {
          select: {
            id: true,
            plateNumber: true,
            makeModel: true,
            fuelType: true,
            tankCapacity: true,
          },
        },
        driver: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            licenseNumber: true,
            driverPhotoUrl: true,
          },
        },
        station: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
        manager: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
      },
    });

    return ok({ orders });
  } catch (e) {
    return handleError(e);
  }
}

async function postHandler(request: Request) {
  try {
    await requireCsrf(request);
    // SEC-007: dispensing on a client account is allowed for web users with
    // clients:write and for field staff who record sales on the mobile app
    // (shifts/reports write). Other mobile permissions no longer qualify.
    const actor = await requireTenantActor();
    const canDispense =
      hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key) ||
      hasPermission(actor, PERMISSIONS.MOBILE_TENANT_SHIFTS_WRITE.key) ||
      hasPermission(actor, PERMISSIONS.MOBILE_TENANT_REPORTS_WRITE.key);
    if (!canDispense) throw new DomainError(403, "forbidden", "You are not allowed to dispense on client accounts.");
    const body = DispenseSchema.parse(await request.json());
    const meta = requestMeta(request);

    // 1. Verify Client Station Access
    const access = await prisma.clientStationAccess.findUnique({
      where: {
        clientId_stationId: {
          clientId: body.clientId,
          stationId: body.stationId,
        },
      },
      include: {
        client: true,
        station: true,
      },
    });

    if (!access || access.tenantId !== actor.tenantId) {
      throw new DomainError(
        403,
        "branch_not_allowed",
        "This corporate client is not authorized to collect fuel from this station branch."
      );
    }

    const client = access.client;
    if (client.status !== "ACTIVE") {
      throw new DomainError(400, "client_inactive", "Client account is suspended or inactive.");
    }
    // COM-001: only approved accounts can fuel.
    if (client.accountStage !== "ACTIVE") {
      throw new DomainError(403, "client_not_approved", "This client's account hasn't been approved yet. Review it on the client's page first.");
    }
    // FIN-003: on credit hold (overdue invoices or put on hold by hand).
    if (client.billingModel === "POSTPAID" && client.creditHoldAt) {
      throw new DomainError(402, "credit_hold", `Credit is on hold for this account: ${client.creditHoldReason ?? "overdue invoices"} Settle the account or ask the station manager.`);
    }

    // 2. Verify Vehicle
    const vehicle = await prisma.clientVehicle.findUnique({
      where: { id: body.vehicleId },
    });
    if (!vehicle || vehicle.clientId !== body.clientId || !vehicle.isActive) {
      throw new DomainError(400, "invalid_vehicle", "Vehicle is invalid or inactive for this client.");
    }

    if (vehicle.fuelType !== body.productType) {
      throw new DomainError(
        400,
        "product_mismatch",
        `Product type mismatch: vehicle requires ${vehicle.fuelType}, but ${body.productType} was selected.`
      );
    }

    // Fraud prevention: Tank Capacity Check
    if (body.liters > Number(vehicle.tankCapacity)) {
      throw new DomainError(
        400,
        "exceeds_tank_capacity",
        `Requested ${body.liters} Liters exceeds vehicle tank maximum capacity of ${vehicle.tankCapacity} Liters.`
      );
    }

    // Daily Limit Check
    if (vehicle.dailyLimitLiters) {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);

      const todayOrders = await prisma.clientFuelOrder.aggregate({
        where: {
          vehicleId: vehicle.id,
          createdAt: { gte: todayStart },
          status: "DISPENSED",
        },
        _sum: { liters: true },
      });

      const todayLiters = Number(todayOrders._sum.liters || 0);
      if (todayLiters + body.liters > Number(vehicle.dailyLimitLiters)) {
        throw new DomainError(
          400,
          "daily_limit_exceeded",
          `Vehicle has reached its daily limit of ${vehicle.dailyLimitLiters} Liters (${todayLiters} L dispensed today).`
        );
      }
    }

    // 3. Verify Driver
    const driver = await prisma.clientDriver.findUnique({
      where: { id: body.driverId },
    });
    if (!driver || driver.clientId !== body.clientId || !driver.isActive) {
      throw new DomainError(400, "invalid_driver", "Driver is invalid or inactive for this client.");
    }

    // 4. Financial Calculations & Solvency Checks
    // SEC-008: the station's configured price, never the client's.
    const pricePerLiter = await requirePriceAt(prisma, {
      tenantId: actor.tenantId,
      stationId: body.stationId,
      productType: body.productType,
    });
    if (pricePerLiter !== undefined && !pricesMatch(pricePerLiter, pricePerLiter)) {
      throw new DomainError(
        409,
        "price_changed",
        `The price for ${body.productType} is now ₦${pricePerLiter.toLocaleString("en-NG")}/L. Refresh and try again.`,
      );
    }
    const totalAmount = Number((body.liters * pricePerLiter).toFixed(2));
    const depositBalance = Number(client.depositBalance);
    const outstandingDebt = Number(client.outstandingDebt);
    const creditLimit = Number(client.creditLimit);

    if (client.billingModel === "PREPAID") {
      if (depositBalance < totalAmount) {
        throw new DomainError(
          402,
          "insufficient_deposit",
          `Insufficient prepaid balance. Available: ₦${depositBalance.toLocaleString()}, Required: ₦${totalAmount.toLocaleString()}.`
        );
      }
    } else {
      // POSTPAID
      if (outstandingDebt + totalAmount > creditLimit) {
        const availableCredit = creditLimit - outstandingDebt;
        throw new DomainError(
          402,
          "credit_limit_exceeded",
          `Credit limit exceeded. Available credit: ₦${availableCredit.toLocaleString()}, Order amount: ₦${totalAmount.toLocaleString()}.`
        );
      }
    }

    // 5. Execute Atomic Transaction (Order + Financial Ledger + Balance Update)
    const result = await prisma.$transaction(async (tx) => {
      // SEC-009: lock the client row and re-check solvency on fresh balances,
      // so two terminals cannot both spend the same deposit / credit line.
      await tx.client.updateMany({
        where: { id: client.id, tenantId: actor.tenantId },
        data: { depositBalance: { increment: 0 } },
      });
      const fresh = await tx.client.findUnique({
        where: { id: client.id },
        select: { depositBalance: true, outstandingDebt: true, creditLimit: true },
      });
      if (!fresh) throw new DomainError(404, "not_found", "Client not found.");
      const depositNow = Number(fresh.depositBalance);
      const debtNow = Number(fresh.outstandingDebt);
      if (client.billingModel === "PREPAID" && depositNow + 0.005 < totalAmount) {
        throw new DomainError(402, "insufficient_deposit", `Insufficient prepaid balance. Available: ₦${depositNow.toLocaleString()}, Required: ₦${totalAmount.toLocaleString()}.`);
      }
      if (client.billingModel !== "PREPAID" && debtNow + totalAmount > Number(fresh.creditLimit) + 0.005) {
        throw new DomainError(402, "credit_limit_exceeded", `Credit limit exceeded. Available credit: ₦${(Number(fresh.creditLimit) - debtNow).toLocaleString()}, Order amount: ₦${totalAmount.toLocaleString()}.`);
      }

      // Create the Fuel Order
      const order = await tx.clientFuelOrder.create({
        data: {
          tenantId: actor.tenantId,
          stationId: body.stationId,
          clientId: body.clientId,
          vehicleId: body.vehicleId,
          driverId: body.driverId,
          productType: body.productType,
          liters: body.liters,
          pricePerLiter: pricePerLiter,
          totalAmount,
          managerId: actor.userId,
          status: "DISPENSED",
          odometerReading: body.odometerReading ?? null,
          driverPhotoUrl: body.driverPhotoUrl ?? null,
          notes: body.notes ?? null,
        },
      });

      // Update Client Balance & Write Ledger
      let balanceBefore = 0;
      let balanceAfter = 0;

      if (client.billingModel === "PREPAID") {
        balanceBefore = depositNow;
        balanceAfter = Number((depositNow - totalAmount).toFixed(2));

        await tx.client.update({
          where: { id: client.id },
          data: { depositBalance: { decrement: totalAmount } },
        });

        await tx.clientWalletLedger.create({
          data: {
            tenantId: actor.tenantId,
            clientId: client.id,
            type: "FUEL_DISPENSE",
            amount: totalAmount,
            balanceBefore,
            balanceAfter,
            reference: order.id,
            description: `${body.liters}L ${body.productType} @ ₦${pricePerLiter}/L dispensed to ${vehicle.plateNumber} at ${access.station.name}`,
          },
        });
      } else {
        // POSTPAID
        balanceBefore = debtNow;
        balanceAfter = Number((debtNow + totalAmount).toFixed(2));

        await tx.client.update({
          where: { id: client.id },
          data: { outstandingDebt: { increment: totalAmount } },
        });

        await tx.clientWalletLedger.create({
          data: {
            tenantId: actor.tenantId,
            clientId: client.id,
            type: "FUEL_DISPENSE",
            amount: totalAmount,
            balanceBefore,
            balanceAfter,
            reference: order.id,
            description: `${body.liters}L ${body.productType} @ ₦${pricePerLiter}/L dispensed to ${vehicle.plateNumber} on credit at ${access.station.name}`,
          },
        });
      }

      return { order, balanceAfter };
    });

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "client.fuel_order.dispense",
      tenantId: actor.tenantId,
      targetType: "ClientFuelOrder",
      targetId: result.order.id,
      after: {
        clientId: client.id,
        vehiclePlate: vehicle.plateNumber,
        driverName: driver.fullName,
        liters: body.liters,
        totalAmount,
        managerId: actor.userId,
      } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return ok({
      order: result.order,
      billingModel: client.billingModel,
      newBalance: result.balanceAfter,
    });
  } catch (e) {
    return handleError(e);
  }
}

// ARCH-007: a retried submit with the same Idempotency-Key replays the first result.
export const POST = idempotent(postHandler);
