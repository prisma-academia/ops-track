import { z } from "zod";
import { prisma } from "@/lib/db/client";
import type { TenantActor } from "@/lib/auth/permissions";
import { pricesMatch } from "@/lib/pricing/current-price";
import { loadFill } from "@/lib/commercial/dispense";
import { assertWithinLimits, litresToday, settleFill, verifyDriver } from "@/lib/commercial/fuel-authorisation";
import { askClientToApprove } from "@/lib/commercial/fill-approval";
import { FILL_DISPENSED_EVENT } from "@/lib/commercial/fill-receipt";
import { enqueue } from "@/lib/outbox";
import { audit } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { DomainError } from "@/lib/api/domain-error";

/**
 * COM-002: the dispense desk. Find a client vehicle allowed at a station by
 * plate, and record a fill on the client account (or send it for approval).
 */
export async function lookupClientVehicles(tenantId: string, stationId: string | null, query: string) {
  if (!stationId) {
    throw new DomainError(400, "station_required", "Station ID is required.");
  }

  // Verify station exists in tenant
  const station = await prisma.station.findUnique({
    where: { id: stationId },
    include: {
      priceControls: {
        orderBy: { effectiveFrom: "desc" },
        take: 4,
      },
    },
  });
  if (!station || station.tenantId !== tenantId) {
    throw new DomainError(404, "station_not_found", "Station branch not found.");
  }

  if (!query) {
    return { matches: [] };
  }

  // Search vehicles whose client has access to this station branch
  const vehicles = await prisma.clientVehicle.findMany({
    where: {
      tenantId: tenantId,
      isActive: true,
      plateNumber: { contains: query.toUpperCase() },
      client: {
        status: "ACTIVE",
        allowedStations: {
          some: { stationId },
        },
      },
    },
    include: {
      client: {
        select: {
          id: true,
          companyName: true,
          email: true,
          phone: true,
          billingModel: true,
          depositBalance: true,
          outstandingDebt: true,
          creditLimit: true,
          approvalRequirement: true,
          approvalThresholdLiters: true,
          dailyMaxLiters: true,
          drivers: {
            where: { isActive: true },
            select: {
              id: true,
              fullName: true,
              phone: true,
              licenseNumber: true,
              driverPhotoUrl: true,
              idCardPhotoUrl: true,
              // Q3 (UX-012): only whether a PIN / code is set; the secrets never leave the server.
              pinCodeHash: true,
              authSecretEnc: true,
            },
          },
        },
      },
    },
    take: 10,
  });

  const results = vehicles.map((v) => {
    const client = v.client;
    const availableBalance =
      client.billingModel === "PREPAID"
        ? Number(client.depositBalance)
        : Number(client.creditLimit) - Number(client.outstandingDebt);

    return {
      vehicle: {
        id: v.id,
        plateNumber: v.plateNumber,
        makeModel: v.makeModel,
        fuelType: v.fuelType,
        tankCapacity: Number(v.tankCapacity),
        dailyLimitLiters: v.dailyLimitLiters ? Number(v.dailyLimitLiters) : null,
      },
      client: {
        id: client.id,
        companyName: client.companyName || client.email,
        email: client.email,
        phone: client.phone,
        billingModel: client.billingModel,
        depositBalance: Number(client.depositBalance),
        outstandingDebt: Number(client.outstandingDebt),
        creditLimit: Number(client.creditLimit),
        availableHeadroom: Math.max(0, availableBalance),
        approvalRequirement: client.approvalRequirement,
        // Q3 (UX-012): `needsProof` = a fill for this driver needs their PIN or one-time code,
        // so the terminal never queues it offline (the code would wait on the phone and may expire).
        drivers: client.drivers.map(({ pinCodeHash, authSecretEnc, ...d }) => ({ ...d, needsProof: !!pinCodeHash || !!authSecretEnc })),
      },
    };
  });

  return { station, matches: results };
}

export const DispenseSchema = z.object({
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
  /** COM-002: the driver's PIN, or the 6-digit code from their QR. */
  driverPin: z.string().regex(/^\d{4,5}$/).optional(),
  driverCode: z.string().regex(/^\d{6}$/).optional(),
});

export type DispenseInput = z.output<typeof DispenseSchema>;

/** Record a fill; the Response is 202 when it waits for the client admin. */
export async function dispenseFill(actor: TenantActor, body: DispenseInput, meta: { ip: string | null; userAgent: string | null }) {
  // 1. Account, station access, vehicle, driver, price and today's usage (COM-002).
  const fill = await loadFill({ tenantId: actor.tenantId, stationId: body.stationId, clientId: body.clientId, vehicleId: body.vehicleId, driverId: body.driverId, productType: body.productType });
  const { client, vehicle, driver, pricePerLiter } = fill;

  // Fraud prevention: a fill can't be bigger than the tank.
  if (body.liters > Number(vehicle.tankCapacity)) {
    throw new DomainError(400, "exceeds_tank_capacity", `Requested ${body.liters} Liters exceeds vehicle tank maximum capacity of ${vehicle.tankCapacity} Liters.`);
  }
  // Vehicle and client daily limits, counted over the tenant's own calendar day.
  assertWithinLimits(body.liters, fill.limits, fill.used);
  // The screen showed a price: refuse if it has changed since.
  if (body.pricePerLiter !== undefined && !pricesMatch(body.pricePerLiter, pricePerLiter)) {
    throw new DomainError(409, "price_changed", `The price for ${body.productType} is now ₦${pricePerLiter.toLocaleString("en-NG")}/L. Refresh and try again.`);
  }
  // 2. The driver proves who they are (PIN or rotating code) when they have one set up.
  const authMethod = await verifyDriver(driver.id, { pin: body.driverPin, code: body.driverCode });

  // 3. Money: quick check now, the binding check under the row lock below.
  const totalAmount = Number((body.liters * pricePerLiter).toFixed(2));
  if (client.billingModel === "PREPAID" && Number(client.depositBalance) < totalAmount) {
    throw new DomainError(402, "insufficient_deposit", `Insufficient prepaid balance. Available: ₦${Number(client.depositBalance).toLocaleString()}, Required: ₦${totalAmount.toLocaleString()}.`);
  }
  if (client.billingModel !== "PREPAID" && Number(client.outstandingDebt) + totalAmount > Number(client.creditLimit)) {
    throw new DomainError(402, "credit_limit_exceeded", `Credit limit exceeded. Available credit: ₦${(Number(client.creditLimit) - Number(client.outstandingDebt)).toLocaleString()}, Order amount: ₦${totalAmount.toLocaleString()}.`);
  }
  const pending = fill.approvalFor(body.liters);
  const description = `${body.liters}L ${body.productType} @ ₦${pricePerLiter}/L dispensed to ${vehicle.plateNumber}${client.billingModel === "PREPAID" ? "" : " on credit"} at ${fill.station.name}`;

  // 4. One transaction: lock the client, re-check today's limits, record the fill, move the money.
  const result = await prisma.$transaction(async (tx) => {
    await tx.client.updateMany({ where: { id: client.id, tenantId: actor.tenantId }, data: { depositBalance: { increment: 0 } } });
    assertWithinLimits(body.liters, fill.limits, await litresToday(tx, { tenantId: actor.tenantId, clientId: client.id, vehicleId: vehicle.id, timeZone: fill.timeZone, now: fill.now }));
    const order = await tx.clientFuelOrder.create({
      data: {
        tenantId: actor.tenantId,
        stationId: body.stationId,
        clientId: body.clientId,
        vehicleId: body.vehicleId,
        driverId: body.driverId,
        productType: body.productType,
        liters: body.liters,
        pricePerLiter,
        totalAmount,
        managerId: actor.userId,
        status: pending ? "PENDING_APPROVAL" : "DISPENSED",
        dispensedAt: pending ? null : fill.now,
        authMethod,
        odometerReading: body.odometerReading ?? null,
        driverPhotoUrl: body.driverPhotoUrl ?? null,
        notes: body.notes ?? null,
      },
    });
    const balanceAfter = pending ? null : await settleFill(tx, { tenantId: actor.tenantId, clientId: client.id, billingModel: client.billingModel, orderId: order.id, totalAmount, description });
    // COM-002: receipt to the client admin, sent by the outbox once this commits.
    if (!pending) await enqueue(tx, { type: FILL_DISPENSED_EVENT, tenantId: actor.tenantId, aggregateType: "ClientFuelOrder", aggregateId: order.id, payload: { orderId: order.id }, dedupeKey: `fill-receipt:${order.id}` });
    return { order, balanceAfter };
  });

  if (pending) await askClientToApprove(result.order.id);

  await audit({
    actorType: "TENANT_USER",
    actorId: actor.userId,
    action: pending ? "client.fuel_order.requested" : "client.fuel_order.dispense",
    tenantId: actor.tenantId,
    targetType: "ClientFuelOrder",
    targetId: result.order.id,
    after: {
      clientId: client.id,
      vehiclePlate: vehicle.plateNumber,
      driverName: driver.fullName,
      liters: body.liters,
      totalAmount,
      authMethod,
      managerId: actor.userId,
    } as object,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  return ok({
    order: result.order,
    status: result.order.status,
    billingModel: client.billingModel,
    newBalance: result.balanceAfter,
    ...(pending ? { message: "Sent to the client's admin for approval. Pump once it's approved." } : {}),
  }, undefined, pending ? 202 : 200);
}
