import type { ProductType } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";
import type { TenantScope } from "./scope";

/**
 * ARCH-003: what a signed-in client (the customer portal) reads and writes
 * about its own account: drivers, vehicles, profile, fills and KYC. Every
 * query is limited to the scope's tenant and the given client.
 */
export type ClientVehicleInput = {
  plateNumber: string;
  makeModel?: string | null;
  fuelType: ProductType;
  tankCapacity: number;
  dailyLimitLiters?: number | null;
};

export function clientPortalRepo(scope: TenantScope, clientId: string) {
  const { db, tenantId } = scope;
  const own = { clientId, tenantId };

  return {
    listActiveDrivers() {
      return db.clientDriver.findMany({ where: { ...own, isActive: true }, orderBy: { createdAt: "desc" } });
    },

    createDriver(input: { fullName: string; phone: string; licenseNumber?: string | null }) {
      return db.clientDriver.create({
        data: { tenantId, clientId, fullName: input.fullName.trim(), phone: input.phone.trim(), licenseNumber: input.licenseNumber?.trim() || null },
      });
    },

    /** The id of one of the account's active drivers, or a 404. */
    async requireActiveDriver(id: string) {
      const driver = await db.clientDriver.findFirst({ where: { id, ...own, isActive: true }, select: { id: true } });
      if (!driver) throw new DomainError(404, "not_found", "Driver not found.");
      return driver;
    },

    async deactivateDriver(id: string) {
      const driver = await db.clientDriver.findFirst({ where: { id, ...own } });
      if (!driver) throw new DomainError(404, "not_found", "Driver not found.");
      await db.clientDriver.update({ where: { id }, data: { isActive: false } });
    },

    listActiveVehicles() {
      return db.clientVehicle.findMany({ where: { ...own, isActive: true }, orderBy: { createdAt: "desc" } });
    },

    /** A new vehicle, or a removed one with the same plate brought back. */
    async addVehicle(input: ClientVehicleInput) {
      const existing = await db.clientVehicle.findUnique({
        where: { tenantId_clientId_plateNumber: { tenantId, clientId, plateNumber: input.plateNumber } },
      });
      const fields = {
        makeModel: input.makeModel ?? null,
        fuelType: input.fuelType,
        tankCapacity: input.tankCapacity,
        dailyLimitLiters: input.dailyLimitLiters ?? null,
      };
      if (existing) {
        if (!existing.isActive) return db.clientVehicle.update({ where: { id: existing.id }, data: { isActive: true, ...fields } });
        throw new DomainError(409, "vehicle_exists", `Plate number ${input.plateNumber} already exists in your fleet.`);
      }
      return db.clientVehicle.create({ data: { tenantId, clientId, plateNumber: input.plateNumber, ...fields } });
    },

    async deactivateVehicle(id: string) {
      const vehicle = await db.clientVehicle.findFirst({ where: { id, ...own } });
      if (!vehicle) throw new DomainError(404, "not_found", "Vehicle not found.");
      await db.clientVehicle.update({ where: { id }, data: { isActive: false } });
    },

    async updateProfile(input: { firstName?: string; lastName?: string; phone?: string; displayName: string }) {
      const client = await db.client.findUnique({ where: { id: clientId } });
      if (!client) throw new DomainError(404, "not_found", "Client not found.");
      const prev = client.profileJson as Record<string, unknown>;
      return db.client.update({
        where: { id: clientId },
        data: {
          firstName: input.firstName?.trim() || null,
          lastName: input.lastName?.trim() || null,
          phone: input.phone?.trim() || null,
          profileJson: { ...prev, name: input.displayName.trim() },
        },
      });
    },

    /** COM-002: fills waiting for the client admin, then the latest ones. */
    async fuelOrders() {
      const select = {
        id: true, status: true, productType: true, liters: true, pricePerLiter: true, totalAmount: true, createdAt: true, decidedAt: true, dispensedAt: true, decisionNote: true,
        vehicle: { select: { plateNumber: true } }, driver: { select: { fullName: true } }, station: { select: { name: true } },
      } as const;
      const [waiting, recent] = await Promise.all([
        db.clientFuelOrder.findMany({ where: { ...own, status: "PENDING_APPROVAL" }, orderBy: { createdAt: "asc" }, select }),
        db.clientFuelOrder.findMany({ where: { ...own, status: { not: "PENDING_APPROVAL" } }, orderBy: { createdAt: "desc" }, take: 50, select }),
      ]);
      return { waiting, recent };
    },

    /** COM-001: the application stage and the documents on file. */
    kycApplication() {
      return db.client.findFirst({
        where: { id: clientId, tenantId },
        select: { accountStage: true, stageReason: true, kycDocuments: { select: { id: true, type: true, number: true, uploadedAt: true }, orderBy: { uploadedAt: "asc" } } },
      });
    },

    /** ID-003: one of the client login's own devices (devices are keyed by login, not tenant). */
    findOwnDevice(id: string, loginId: string) {
      return db.device.findFirst({ where: { id, userType: "CLIENT", userId: loginId }, select: { id: true, revokedAt: true } });
    },
  };
}

export type ClientPortalRepo = ReturnType<typeof clientPortalRepo>;
