import type { ClientInvoiceStatus, Prisma, ProductType } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";
import { withTenantRls } from "@/lib/db/rls";
import type { TenantScope } from "./scope";

/**
 * ARCH-003: corporate client accounts as the workspace sees them (the
 * clients pages and the dispense screen): the account, its stations,
 * drivers, vehicles, KYC documents, invoices and fills.
 */
export type ClientListFilter = {
  stationId?: string | null;
  accountStage?: Prisma.ClientWhereInput["accountStage"] | null;
  includeDetails?: boolean;
};

export type ClientCreateInput = {
  email: string;
  companyName: string;
  rcNumber?: string | null;
  contactPerson?: string | null;
  phone?: string | null;
  address?: string | null;
  billingModel: "PREPAID" | "POSTPAID";
  creditLimit: number;
  billingCycleDays: number;
  approvalRequirement: "MANAGER_ONLY" | "CLIENT_ADMIN_ALWAYS" | "OVER_THRESHOLD_ONLY";
  approvalThresholdLiters?: number | null;
  dailyMaxLiters?: number | null;
  allowedStationIds: string[];
};

export type ClientUpdateInput = Partial<Omit<ClientCreateInput, "email" | "allowedStationIds">> & {
  status?: "ACTIVE" | "SUSPENDED";
  paymentTermsDays?: number;
  holdAfterDays?: number;
  offlineAllowance?: boolean;
  allowedStationIds?: string[];
};

export type ClientDriverInput = {
  fullName?: string;
  phone?: string;
  licenseNumber?: string | null;
  idCardPhotoUrl?: string | null;
  driverPhotoUrl?: string | null;
  isActive?: boolean;
};

export type ClientVehicleUpdate = {
  plateNumber?: string;
  makeModel?: string | null;
  fuelType?: ProductType;
  tankCapacity?: number;
  dailyLimitLiters?: number | null;
  isActive?: boolean;
};

const INVOICE_STATUSES = ["DRAFT", "ISSUED", "UNPAID", "PART_PAID", "OVERDUE", "PAID", "CANCELLED", "WRITTEN_OFF"];

const listInclude = (includeDetails: boolean) =>
  ({
    _count: { select: { allowedStations: true, vehicles: true, drivers: true, fuelOrders: true } },
    ...(includeDetails
      ? {
          vehicles: {
            where: { isActive: true },
            select: { id: true, plateNumber: true, makeModel: true, fuelType: true, tankCapacity: true, dailyLimitLiters: true },
          },
          drivers: {
            where: { isActive: true },
            select: { id: true, fullName: true, phone: true, licenseNumber: true, driverPhotoUrl: true, idCardPhotoUrl: true },
          },
          allowedStations: { include: { station: { select: { id: true, name: true, code: true } } } },
        }
      : {}),
  }) satisfies Prisma.ClientInclude;

const detailInclude = {
  allowedStations: { include: { station: { select: { id: true, code: true, name: true, location: true, state: true } } } },
  vehicles: { orderBy: { createdAt: "desc" } },
  drivers: { orderBy: { createdAt: "desc" } },
  walletLedgers: { orderBy: { createdAt: "desc" }, take: 25 },
  fuelOrders: {
    orderBy: { createdAt: "desc" },
    take: 25,
    include: {
      station: { select: { id: true, name: true, code: true } },
      vehicle: { select: { id: true, plateNumber: true, makeModel: true, fuelType: true } },
      driver: { select: { id: true, fullName: true, phone: true } },
      manager: { select: { id: true, firstName: true, lastName: true, email: true } },
    },
  },
  invoices: { orderBy: { createdAt: "desc" }, take: 10 },
} satisfies Prisma.ClientInclude;

const fillInclude = {
  client: { select: { id: true, companyName: true, email: true, phone: true, billingModel: true } },
  vehicle: { select: { id: true, plateNumber: true, makeModel: true, fuelType: true, tankCapacity: true } },
  driver: { select: { id: true, fullName: true, phone: true, licenseNumber: true, driverPhotoUrl: true } },
  station: { select: { id: true, name: true, code: true } },
  manager: { select: { id: true, firstName: true, lastName: true, email: true } },
} satisfies Prisma.ClientFuelOrderInclude;

export function clientsRepo(scope: TenantScope) {
  const { db, tenantId } = scope;

  const where = (f: ClientListFilter): Prisma.ClientWhereInput => ({
    tenantId,
    ...(f.stationId ? { allowedStations: { some: { stationId: f.stationId } } } : {}),
    ...(f.accountStage ? { accountStage: f.accountStage } : {}),
  });

  /** The account in this workspace, or a 404 with `message`. */
  const requireClient = async (id: string, message = "Client not found.") => {
    const client = await db.client.findUnique({ where: { id } });
    if (!client || client.tenantId !== tenantId) throw new DomainError(404, "not_found", message);
    return client;
  };

  const replaceStations = async (clientId: string, stationIds: string[]) => {
    await db.clientStationAccess.deleteMany({ where: { clientId } });
    if (stationIds.length > 0) {
      await db.clientStationAccess.createMany({ data: stationIds.map((stationId) => ({ tenantId, clientId, stationId })) });
    }
  };

  const requireDriver = async (clientId: string, driverId: string) => {
    const driver = await db.clientDriver.findUnique({ where: { id: driverId }, include: { _count: { select: { orders: true } } } });
    if (!driver || driver.clientId !== clientId || driver.tenantId !== tenantId) throw new DomainError(404, "not_found", "Driver not found.");
    return driver;
  };

  const requireVehicle = async (clientId: string, vehicleId: string) => {
    const vehicle = await db.clientVehicle.findUnique({ where: { id: vehicleId }, include: { _count: { select: { orders: true } } } });
    if (!vehicle || vehicle.clientId !== clientId || vehicle.tenantId !== tenantId) throw new DomainError(404, "not_found", "Vehicle not found.");
    return vehicle;
  };

  const plateTaken = (clientId: string, plateNumber: string) =>
    db.clientVehicle.findUnique({ where: { tenantId_clientId_plateNumber: { tenantId, clientId, plateNumber } } });

  return {
    requireClient,

    async listPage(f: ClientListFilter, page: { take: number; skip: number }) {
      const w = where(f);
      const [totalCount, rows] = await Promise.all([
        db.client.count({ where: w }),
        db.client.findMany({ where: w, orderBy: { createdAt: "desc" }, take: page.take, skip: page.skip, include: listInclude(!!f.includeDetails) }),
      ]);
      return { totalCount, rows };
    },

    listAfter(f: ClientListFilter, page: { take: number; cursor: string | null }) {
      return db.client.findMany({
        where: where(f),
        orderBy: { createdAt: "desc" },
        take: page.take,
        ...(page.cursor ? { skip: 1, cursor: { id: page.cursor } } : {}),
        include: listInclude(!!f.includeDetails),
      });
    },

    findByEmail(email: string) {
      return db.client.findUnique({ where: { tenantId_email: { tenantId, email } } });
    },

    /** Call inside `inTenantTransaction`: the account and its stations commit together. */
    async create(input: ClientCreateInput) {
      const created = await db.client.create({
        data: {
          tenantId,
          email: input.email.toLowerCase(),
          companyName: input.companyName,
          rcNumber: input.rcNumber ?? null,
          contactPerson: input.contactPerson ?? null,
          phone: input.phone ?? null,
          address: input.address ?? null,
          billingModel: input.billingModel,
          creditLimit: input.creditLimit,
          billingCycleDays: input.billingCycleDays,
          approvalRequirement: input.approvalRequirement,
          approvalThresholdLiters: input.approvalThresholdLiters ?? null,
          dailyMaxLiters: input.dailyMaxLiters ?? null,
        },
      });
      if (input.allowedStationIds && input.allowedStationIds.length > 0) {
        await db.clientStationAccess.createMany({ data: input.allowedStationIds.map((stationId) => ({ tenantId, clientId: created.id, stationId })) });
      }
      return created;
    },

    async detail(id: string) {
      const client = await db.client.findUnique({ where: { id }, include: detailInclude });
      if (!client || client.tenantId !== tenantId) throw new DomainError(404, "not_found", "Client organization not found.");
      return client;
    },

    /** Call inside `inTenantTransaction` with the row read before: fields left out keep their value. */
    async update(existing: Awaited<ReturnType<typeof requireClient>>, body: ClientUpdateInput) {
      const id = existing.id;
      const client = await db.client.update({
        where: { id },
        data: {
          companyName: body.companyName ?? existing.companyName,
          rcNumber: body.rcNumber !== undefined ? body.rcNumber : existing.rcNumber,
          contactPerson: body.contactPerson !== undefined ? body.contactPerson : existing.contactPerson,
          phone: body.phone !== undefined ? body.phone : existing.phone,
          address: body.address !== undefined ? body.address : existing.address,
          status: body.status ?? existing.status,
          billingModel: body.billingModel ?? existing.billingModel,
          creditLimit: body.creditLimit !== undefined ? body.creditLimit : existing.creditLimit,
          billingCycleDays: body.billingCycleDays ?? existing.billingCycleDays,
          paymentTermsDays: body.paymentTermsDays ?? existing.paymentTermsDays,
          holdAfterDays: body.holdAfterDays ?? existing.holdAfterDays,
          // COM-005: only prepaid accounts can fuel offline; moving to postpaid switches it off.
          offlineAllowance: (body.billingModel ?? existing.billingModel) === "PREPAID" ? (body.offlineAllowance ?? existing.offlineAllowance) : false,
          approvalRequirement: body.approvalRequirement ?? existing.approvalRequirement,
          approvalThresholdLiters: body.approvalThresholdLiters !== undefined ? body.approvalThresholdLiters : existing.approvalThresholdLiters,
          dailyMaxLiters: body.dailyMaxLiters !== undefined ? body.dailyMaxLiters : existing.dailyMaxLiters,
        },
      });
      if (body.allowedStationIds !== undefined) await replaceStations(id, body.allowedStationIds);
      return client;
    },

    /** Call inside `inTenantTransaction`. */
    replaceStations,

    async assertStationsInTenant(stationIds: string[]) {
      if (stationIds.length === 0) return;
      const valid = await db.station.findMany({ where: { id: { in: stationIds }, tenantId }, select: { id: true } });
      if (valid.length !== stationIds.length) {
        throw new DomainError(400, "invalid_stations", "One or more selected stations are invalid or not in this organization.");
      }
    },

    setPassword(id: string, passwordHash: string) {
      return db.client.update({ where: { id }, data: { passwordHash, mustChangePassword: true } });
    },

    // Drivers

    listDrivers(clientId: string) {
      return db.clientDriver.findMany({ where: { clientId, tenantId }, orderBy: { createdAt: "desc" } });
    },

    createDriver(clientId: string, input: Required<Pick<ClientDriverInput, "fullName" | "phone">> & ClientDriverInput) {
      return db.clientDriver.create({
        data: {
          tenantId,
          clientId,
          fullName: input.fullName,
          phone: input.phone,
          licenseNumber: input.licenseNumber ?? null,
          idCardPhotoUrl: input.idCardPhotoUrl ?? null,
          driverPhotoUrl: input.driverPhotoUrl ?? null,
          isActive: true,
        },
      });
    },

    async updateDriver(clientId: string, driverId: string, body: ClientDriverInput) {
      const { _count, ...driver } = await requireDriver(clientId, driverId);
      void _count;
      const updated = await db.clientDriver.update({
        where: { id: driverId },
        data: {
          fullName: body.fullName ?? driver.fullName,
          phone: body.phone ?? driver.phone,
          licenseNumber: body.licenseNumber !== undefined ? body.licenseNumber : driver.licenseNumber,
          idCardPhotoUrl: body.idCardPhotoUrl !== undefined ? body.idCardPhotoUrl : driver.idCardPhotoUrl,
          driverPhotoUrl: body.driverPhotoUrl !== undefined ? body.driverPhotoUrl : driver.driverPhotoUrl,
          isActive: body.isActive !== undefined ? body.isActive : driver.isActive,
        },
      });
      return { before: driver, updated };
    },

    /** A driver with fills on record is only switched off; one without is deleted. */
    async removeDriver(clientId: string, driverId: string): Promise<"deactivated" | "deleted"> {
      const driver = await requireDriver(clientId, driverId);
      if (driver._count.orders > 0) {
        await db.clientDriver.update({ where: { id: driverId }, data: { isActive: false } });
        return "deactivated";
      }
      await db.clientDriver.delete({ where: { id: driverId } });
      return "deleted";
    },

    // Vehicles

    listVehicles(clientId: string) {
      return db.clientVehicle.findMany({ where: { clientId, tenantId }, orderBy: { createdAt: "desc" } });
    },

    async createVehicle(clientId: string, input: { plateNumber: string; makeModel?: string | null; fuelType: ProductType; tankCapacity: number; dailyLimitLiters?: number | null }) {
      if (await plateTaken(clientId, input.plateNumber)) {
        throw new DomainError(409, "plate_exists", "A vehicle with this plate number is already registered for this client.");
      }
      return db.clientVehicle.create({
        data: {
          tenantId,
          clientId,
          plateNumber: input.plateNumber,
          makeModel: input.makeModel ?? null,
          fuelType: input.fuelType,
          tankCapacity: input.tankCapacity,
          dailyLimitLiters: input.dailyLimitLiters ?? null,
          isActive: true,
        },
      });
    },

    async updateVehicle(clientId: string, vehicleId: string, body: ClientVehicleUpdate) {
      const { _count, ...vehicle } = await requireVehicle(clientId, vehicleId);
      void _count;
      if (body.plateNumber && body.plateNumber !== vehicle.plateNumber && (await plateTaken(clientId, body.plateNumber))) {
        throw new DomainError(409, "plate_exists", "Vehicle with this plate number already exists.");
      }
      const updated = await db.clientVehicle.update({
        where: { id: vehicleId },
        data: {
          plateNumber: body.plateNumber ?? vehicle.plateNumber,
          makeModel: body.makeModel !== undefined ? body.makeModel : vehicle.makeModel,
          fuelType: body.fuelType ?? vehicle.fuelType,
          tankCapacity: body.tankCapacity ?? vehicle.tankCapacity,
          dailyLimitLiters: body.dailyLimitLiters !== undefined ? body.dailyLimitLiters : vehicle.dailyLimitLiters,
          isActive: body.isActive !== undefined ? body.isActive : vehicle.isActive,
        },
      });
      return { before: vehicle, updated };
    },

    /** A vehicle with fills on record is only switched off; one without is deleted. */
    async removeVehicle(clientId: string, vehicleId: string): Promise<"deactivated" | "deleted"> {
      const vehicle = await requireVehicle(clientId, vehicleId);
      if (vehicle._count.orders > 0) {
        await db.clientVehicle.update({ where: { id: vehicleId }, data: { isActive: false } });
        return "deactivated";
      }
      await db.clientVehicle.delete({ where: { id: vehicleId } });
      return "deleted";
    },

    // KYC, invoices, fills

    async kycDocument(clientId: string, docId: string) {
      const doc = await db.clientKycDocument.findFirst({ where: { id: docId, clientId, tenantId }, select: { storageKey: true, url: true, type: true } });
      if (!doc || (!doc.storageKey && !doc.url)) throw new DomainError(404, "not_found", "Document not found.");
      return doc;
    },

    /** FIN-001: up to 500 invoices, newest first. ARCH-012: RLS pilot context "client_invoicing" (no-op unless switched on). */
    listInvoices(f: { status?: string | null; clientId?: string | null }) {
      return withTenantRls("client_invoicing", (rls) =>
        rls.clientInvoice.findMany({
          where: {
            tenantId,
            ...(f.status && INVOICE_STATUSES.includes(f.status) ? { status: f.status as ClientInvoiceStatus } : {}),
            ...(f.clientId ? { clientId: f.clientId } : {}),
          },
          include: { client: { select: { id: true, companyName: true, firstName: true, lastName: true } }, _count: { select: { lines: true } } },
          orderBy: { createdAt: "desc" },
          take: 500,
        }),
      );
    },

    async invoice(id: string) {
      const invoice = await db.clientInvoice.findFirst({
        where: { id, tenantId },
        // Q1/Q2: credit notes and the write-off come with the invoice.
        include: { client: { select: { id: true, companyName: true, firstName: true, lastName: true, email: true, address: true, rcNumber: true } }, lines: { orderBy: { dispensedAt: "asc" } }, adjustments: { orderBy: { createdAt: "asc" } } },
      });
      if (!invoice) throw new DomainError(404, "not_found", "Invoice not found.");
      return invoice;
    },

    /** The latest 50 client fills, optionally at one station. */
    recentFills(stationId?: string | null) {
      return db.clientFuelOrder.findMany({
        where: { tenantId, ...(stationId ? { stationId } : {}) },
        orderBy: { createdAt: "desc" },
        take: 50,
        include: fillInclude,
      });
    },
  };
}

export type ClientsRepo = ReturnType<typeof clientsRepo>;
