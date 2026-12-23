import type { ProductType } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { requirePriceAt } from "@/lib/pricing/current-price";
import { PERMISSIONS } from "@/lib/auth/permissions";

/** Who may pump on a client account: client managers, or attendants and supervisors on the station app. */
export const DISPENSE_AUTH = {
  kind: "tenant",
  anyOf: [PERMISSIONS.TENANT_CLIENTS_WRITE.key, PERMISSIONS.MOBILE_TENANT_SHIFTS_WRITE.key, PERMISSIONS.MOBILE_TENANT_REPORTS_WRITE.key],
  forbiddenMessage: "You are not allowed to dispense on client accounts.",
} as const;
import { litresToday, needsClientApproval, remaining, tenantTimeZone, type Limits } from "./fuel-authorisation";

/**
 * COM-002: everything the pump needs to know before a client fill, shared by
 * the dispense, preview and completion routes so they apply the same rules.
 */
export type FillRequest = { tenantId: string; stationId: string; clientId: string; vehicleId: string; driverId: string; productType: ProductType; now?: Date };

export async function loadFill(req: FillRequest) {
  const now = req.now ?? new Date();
  const access = await prisma.clientStationAccess.findUnique({
    where: { clientId_stationId: { clientId: req.clientId, stationId: req.stationId } },
    include: { client: true, station: true },
  });
  if (!access || access.tenantId !== req.tenantId) {
    throw new DomainError(403, "branch_not_allowed", "This corporate client is not authorized to collect fuel from this station branch.");
  }
  const client = access.client;
  if (client.status !== "ACTIVE") throw new DomainError(400, "client_inactive", "Client account is suspended or inactive.");
  // COM-001: only approved accounts can fuel.
  if (client.accountStage !== "ACTIVE") throw new DomainError(403, "client_not_approved", "This client's account hasn't been approved yet. Review it on the client's page first.");
  // FIN-003: on credit hold (overdue invoices or put on hold by hand).
  if (client.billingModel === "POSTPAID" && client.creditHoldAt) {
    throw new DomainError(402, "credit_hold", `Credit is on hold for this account: ${client.creditHoldReason ?? "overdue invoices"} Settle the account or ask the station manager.`);
  }

  const vehicle = await prisma.clientVehicle.findUnique({ where: { id: req.vehicleId } });
  if (!vehicle || vehicle.clientId !== req.clientId || !vehicle.isActive) throw new DomainError(400, "invalid_vehicle", "Vehicle is invalid or inactive for this client.");
  if (vehicle.fuelType !== req.productType) {
    throw new DomainError(400, "product_mismatch", `Product type mismatch: vehicle requires ${vehicle.fuelType}, but ${req.productType} was selected.`);
  }
  const driver = await prisma.clientDriver.findUnique({ where: { id: req.driverId }, select: { id: true, clientId: true, isActive: true, fullName: true } });
  if (!driver || driver.clientId !== req.clientId || !driver.isActive) throw new DomainError(400, "invalid_driver", "Driver is invalid or inactive for this client.");
  const driverCreds = await prisma.clientDriver.findUniqueOrThrow({ where: { id: driver.id }, select: { pinCodeHash: true, authSecretEnc: true } });

  // SEC-008: the station's configured price, never the client's.
  const pricePerLiter = await requirePriceAt(prisma, { tenantId: req.tenantId, stationId: req.stationId, productType: req.productType });
  const timeZone = await tenantTimeZone(req.tenantId);
  const limits: Limits = {
    vehicleDaily: vehicle.dailyLimitLiters === null ? null : Number(vehicle.dailyLimitLiters),
    clientDaily: client.dailyMaxLiters === null ? null : Number(client.dailyMaxLiters),
  };
  const used = await litresToday(prisma, { tenantId: req.tenantId, clientId: client.id, vehicleId: vehicle.id, timeZone, now });

  return {
    now, client, station: access.station, vehicle, driver, pricePerLiter, timeZone, limits, used,
    driverAuth: { pin: !!driverCreds.pinCodeHash, code: !!driverCreds.authSecretEnc },
    approvalFor: (liters: number) => needsClientApproval(client.approvalRequirement, liters, client.approvalThresholdLiters === null ? null : Number(client.approvalThresholdLiters)),
  };
}

export type Fill = Awaited<ReturnType<typeof loadFill>>;

/** What the attendant sees before pumping (US-11.3). */
export function fillPreview(f: Fill, liters?: number) {
  const left = remaining(f.limits, f.used);
  const available = f.client.billingModel === "PREPAID" ? Number(f.client.depositBalance) : Number(f.client.creditLimit) - Number(f.client.outstandingDebt);
  const capByMoney = f.pricePerLiter > 0 ? Math.floor((Math.max(0, available) / f.pricePerLiter) * 100) / 100 : 0;
  const caps = [Number(f.vehicle.tankCapacity), capByMoney, left.vehicle, left.client].filter((x): x is number => x !== null);
  return {
    pricePerLiter: f.pricePerLiter,
    billingModel: f.client.billingModel,
    available: Number(available.toFixed(2)),
    usedToday: f.used,
    remainingToday: left,
    tankCapacity: Number(f.vehicle.tankCapacity),
    maxLitres: Math.max(0, Math.min(...caps)),
    driverMustAuthenticate: f.driverAuth.pin || f.driverAuth.code,
    driverMethods: f.driverAuth,
    approvalRule: f.client.approvalRequirement,
    approvalThresholdLiters: f.client.approvalThresholdLiters === null ? null : Number(f.client.approvalThresholdLiters),
    needsApproval: liters !== undefined ? f.approvalFor(liters) : null,
    timeZone: f.timeZone,
  };
}
