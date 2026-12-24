/**
 * D-04 demo seed: "Arewa Petroleum", a four-station chain in Kano, Kaduna and
 * Abuja. Writes the masters (stations, tanks with strapping charts, pumps,
 * nozzles, staff, banks, depots, credit clients) and then simulates each
 * business day: dips per tank (sessions, closings, readings), meter shifts,
 * receipts on waybills with small transit losses, sales, tenders, client
 * fills, expenses, lodgements and the exceptions a real chain would raise.
 * Postings, summaries and read models are produced afterwards by the
 * existing services (see `../seed-demo.ts`).
 */
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../../lib/generated/prisma/client";
import { ALL_STATION_PERMISSION_KEYS, PERMISSIONS } from "../../lib/auth/permissions";
import { vcf15, type StrappingPoint } from "../../lib/station/strapping";
import {
  CLIENTS,
  DEPOT_DISCOUNT,
  DEPOTS,
  DRIVERS_STATION,
  PRODUCTS,
  STATION_BANKS,
  STATION_COMPANY,
  STATION_HQ_STAFF,
  STATION_SLUG,
  STATIONS,
  TRUCK_PLATES_STATION,
  type ClientSeed,
  type DepotCode,
  type Person,
  type Product,
  type StationSeed,
} from "./data";
import {
  addDays,
  at,
  between,
  chance,
  childSeed,
  cylinderChart,
  dbDate,
  demandFactor,
  dipFor,
  emailLocal,
  fullName,
  gauss,
  intBetween,
  money,
  phone,
  pick,
  poisson,
  priceChangeDays,
  priceOn,
  r2,
  seededRng,
  weekday,
  ymd,
  type Rng,
} from "./helpers";

export type SeedCtx = { db: PrismaClient; passwordHash: string; days: string[]; today: string; now: Date; trialPlanVersionId: string | null; seed: number };

export type StationChainResult = {
  tenantId: string;
  ownerId: string;
  /** Waybill receipts to post through the existing posting rules. */
  receipts: Array<{ waybillId: string; stationId: string; supplierId: string; product: Product; loaded: number; received: number; landed: number; day: string }>;
  openingStock: Array<{ stationId: string; product: Product; litres: number; value: number }>;
  floats: Array<{ stationId: string; amount: number }>;
  logins: string[];
};

const CHUNK = 2000;
async function insert<T>(rows: T[], write: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += CHUNK) await write(rows.slice(i, i + CHUNK));
}

const SUPERVISOR_PERMS = ALL_STATION_PERMISSION_KEYS.filter((k) => !k.endsWith("settings:write") && !k.startsWith("tenant.users") && !k.startsWith("tenant.roles") && !k.startsWith("tenant.station.roles"));
const ATTENDANT_PERMS = [
  PERMISSIONS.TENANT_STATIONS_READ.key,
  PERMISSIONS.TENANT_SHIFTS_READ.key,
  PERMISSIONS.TENANT_SHIFTS_WRITE.key,
  PERMISSIONS.TENANT_DIPPINGS_READ.key,
  PERMISSIONS.TENANT_TICKETS_READ.key,
  PERMISSIONS.TENANT_TICKETS_WRITE.key,
] as string[];
const CASHIER_PERMS = [
  ...ATTENDANT_PERMS,
  PERMISSIONS.TENANT_EXPENSES_READ.key,
  PERMISSIONS.TENANT_EXPENSES_WRITE.key,
  PERMISSIONS.TENANT_CLIENTS_READ.key,
] as string[];

const DENSITY: Record<Product, [number, number]> = { PMS: [738, 748], AGO: [832, 850], DPK: [788, 805] };
const POS_SHARE: Record<string, number> = { Kano: 0.36, Kaduna: 0.4, FCT: 0.47 };
const TRANSFER_SHARE: Record<string, number> = { Kano: 0.18, Kaduna: 0.2, FCT: 0.24 };
const NNPC_CODE: Record<string, string> = { NNPC_KANO: "KN", NNPC_KADUNA: "KD", NNPC_SULEJA: "SL" };
const ELECTRIC: Record<string, string> = { Kano: "KEDCO", Kaduna: "Kaduna Electric", FCT: "AEDC" };

type TankState = { id: string; product: Product; capacity: number; points: StrappingPoint[]; chartId: string; level: number; nozzles: Array<{ id: string; pumpId: string; name: string; meter: number }> };
type StationState = { seed: StationSeed; id: string; tanks: Record<Product, TankState>; managerId: string; cashierId: string; attendantIds: string[]; posTerminal: string };
type FillPlan = { id: string; client: ClientRow; vehicleId: string; plate: string; driverId: string; product: Product; litres: number; at: Date; station: StationState; voided: boolean; odometer: number };
type ClientRow = { id: string; seed: ClientSeed; vehicles: Array<{ id: string; plate: string; fuel: Product; perFill: [number, number] }>; drivers: string[] };

export async function seedStationChain(ctx: SeedCtx): Promise<StationChainResult> {
  const { db, days, today } = ctx;
  const rng = seededRng(childSeed(ctx.seed, 1));
  const N = days.length;
  const tenantId = randomUUID();
  const orgId = randomUUID();
  const host = STATION_COMPANY.emailHost;
  const logins: string[] = [];

  // ── Workspace, roles, people ─────────────────────────────────────────────
  const hq = STATION_HQ_STAFF.map((p) => ({ ...p, id: randomUUID() }));
  const owner = hq.find((p) => p.role === "owner")!;
  const ops = hq.find((p) => p.role === "ops")!;
  const accounts = hq.find((p) => p.role === "accounts")!;

  await db.tenant.create({
    data: {
      id: tenantId,
      slug: STATION_SLUG,
      name: STATION_COMPANY.name,
      ownerUserId: owner.id,
      companyEmail: `info@${host}`,
      companyPhone: phone(rng),
      addressLine1: STATION_COMPANY.address,
      city: STATION_COMPANY.city,
      region: STATION_COMPANY.region,
      country: "NG",
      activeModules: ["STATION"],
      trialDays: 30,
      trialStartedAt: at(today, 9),
      trialEndsAt: at(addDays(today, 30), 23, 59),
      ledgerCutoverDate: dbDate(days[0]),
      notes: "demo-seed: D-04 synthetic demo workspace (station chain).",
    },
  });
  await db.organization.create({ data: { id: orgId, tenantId, name: "Arewa Petroleum Head Office", slug: "head-office", type: "INTERNAL", companyEmail: `info@${host}`, address: STATION_COMPANY.address, state: "Kano", lga: "Fagge", contactPerson: fullName(owner), contactPhone: phone(rng), contactPosition: "Managing Director" } });
  await db.tenantModule.create({ data: { tenantId, module: "STATION", status: "ACTIVE", enabledAt: at(today, 9) } });
  if (ctx.trialPlanVersionId) {
    await db.billingSubscription.create({ data: { tenantId, planVersionId: ctx.trialPlanVersionId, status: "TRIALING", trialEndsAt: at(addDays(today, 30), 23, 59) } });
  }
  const roleIds = { supervisor: randomUUID(), cashier: randomUUID(), attendant: randomUUID() };
  await db.roleTemplate.createMany({
    data: [
      { id: roleIds.supervisor, scope: "TENANT", tenantId, name: "Station Supervisor", description: "Runs the station day: dips, shifts, tenders, approvals below the limit.", module: "STATION", permissions: SUPERVISOR_PERMS },
      { id: roleIds.cashier, scope: "TENANT", tenantId, name: "Cashier", description: "Counts tenders and records expenses.", module: "STATION", permissions: CASHIER_PERMS },
      { id: roleIds.attendant, scope: "TENANT", tenantId, name: "Pump Attendant", description: "Opens and closes nozzle shifts.", module: "STATION", permissions: ATTENDANT_PERMS },
    ],
  });

  const users: Prisma.TenantUserCreateManyInput[] = [];
  const addUser = (p: Person & { id: string }, email: string, perms: string[], extra: Partial<Prisma.TenantUserCreateManyInput> = {}) => {
    users.push({ id: p.id, tenantId, email, passwordHash: ctx.passwordHash, mustChangePassword: false, firstName: p.first, lastName: p.last, otherName: p.other ?? null, phone: phone(rng), organizationId: orgId, activeModules: ["STATION"], stationPermissions: perms, createdAt: at(days[0], 9), lastLoginAt: at(addDays(today, -1), 8, intBetween(rng, 0, 59)), ...extra });
    logins.push(email);
  };
  addUser(owner, `owner@${host}`, ALL_STATION_PERMISSION_KEYS, { isOwner: true });
  addUser(ops, `ops@${host}`, SUPERVISOR_PERMS, { approvalLimit: "5000000.00" });
  addUser(accounts, `accounts@${host}`, SUPERVISOR_PERMS, { approvalLimit: "2000000.00" });

  const stations: StationState[] = [];
  for (const s of STATIONS) {
    const managerId = randomUUID();
    const cashierId = randomUUID();
    const attendantIds = s.attendants.map(() => randomUUID());
    const slugPart = s.code.toLowerCase().replace("ap-", "");
    addUser({ ...s.manager, id: managerId }, `${emailLocal(s.manager)}.${slugPart}@${host}`, SUPERVISOR_PERMS, { stationRoleTemplateId: roleIds.supervisor, approvalLimit: "500000.00" });
    addUser({ ...s.cashier, id: cashierId }, `${emailLocal(s.cashier)}.${slugPart}@${host}`, CASHIER_PERMS, { stationRoleTemplateId: roleIds.cashier });
    s.attendants.forEach((a, k) => addUser({ ...a, id: attendantIds[k] }, `${emailLocal(a)}.${slugPart}@${host}`, ATTENDANT_PERMS, { stationRoleTemplateId: roleIds.attendant }));
    stations.push({ seed: s, id: randomUUID(), tanks: {} as Record<Product, TankState>, managerId, cashierId, attendantIds, posTerminal: `2057${s.code.slice(3).replace("-", "")}${intBetween(rng, 10, 99)}` });
  }
  await db.tenantUser.createMany({ data: users });

  // ── Stations, tanks, charts, pumps, nozzles ──────────────────────────────
  const charts: Prisma.TankStrappingChartCreateManyInput[] = [];
  const pumps: Prisma.PumpCreateManyInput[] = [];
  const nozzles: Prisma.NozzleCreateManyInput[] = [];
  const tanks: Prisma.TankCreateManyInput[] = [];
  for (const st of stations) {
    const s = st.seed;
    await db.station.create({
      data: {
        id: st.id, tenantId, organizationId: orgId, code: s.code, name: s.name, location: s.address, state: s.state, lga: s.lga, latitude: s.lat, longitude: s.lng, createdAt: at(days[0], 8),
        staff: { connect: [{ id: st.managerId }, { id: st.cashierId }, ...st.attendantIds.map((id) => ({ id }))] },
      },
    });
    let pumpNo = 1;
    for (const p of PRODUCTS) {
      const id = randomUUID();
      const chartId = randomUUID();
      const { points, maxCm } = cylinderChart(s.capacity[p]);
      const start = s.capacity[p] * between(rng, 0.55, 0.75);
      const tankNozzles: TankState["nozzles"] = [];
      for (let k = 0; k < s.pumps[p]; k++) {
        const pumpId = randomUUID();
        pumps.push({ id: pumpId, tenantId, stationId: st.id, tankId: id, name: `Pump ${pumpNo}` });
        const sides = p === "DPK" ? ["A"] : ["A", "B"];
        for (const side of sides) {
          const nid = randomUUID();
          nozzles.push({ id: nid, tenantId, pumpId, name: `Pump ${pumpNo} Nozzle ${side}` });
          tankNozzles.push({ id: nid, pumpId, name: `Pump ${pumpNo} Nozzle ${side}`, meter: r2(between(rng, 350_000, 2_400_000)) });
        }
        pumpNo++;
      }
      tanks.push({ id, tenantId, stationId: st.id, name: `${p} Tank 1`, productType: p, capacity: s.capacity[p], currentLiters: 0 });
      charts.push({ id: chartId, tenantId, tankId: id, version: 1, points: points as unknown as Prisma.InputJsonValue, maxCm, maxLiters: s.capacity[p], sourceName: `Calibration certificate, ${s.state} State Weights and Measures`, createdById: owner.id, createdAt: at(days[0], 8) });
      st.tanks[p] = { id, product: p, capacity: s.capacity[p], points, chartId, level: dipFor(points, start).litres, nozzles: tankNozzles };
    }
  }
  await db.tank.createMany({ data: tanks });
  await db.tankStrappingChart.createMany({ data: charts });
  await db.pump.createMany({ data: pumps });
  await db.nozzle.createMany({ data: nozzles });

  // ── Banks, POS terminals, suppliers, depots ──────────────────────────────
  const bankIds = STATION_BANKS.map(() => randomUUID());
  await db.bankAccount.createMany({
    data: STATION_BANKS.map((b, k) => ({ id: bankIds[k], tenantId, organizationId: orgId, scope: "STATION" as const, accountName: `${STATION_COMPANY.name} - ${b.label}`, accountNumber: b.accountNumber, bankName: b.bankName, bankCode: b.bankCode, showToClients: k === 0 })),
  });
  const [collectionsBank, posBank, transferBank] = bankIds;
  await db.stationBankAccount.createMany({ data: stations.flatMap((st) => bankIds.map((bankAccountId) => ({ tenantId, bankAccountId, stationId: st.id, assignedById: owner.id }))) });
  await db.posTerminal.createMany({ data: stations.map((st) => ({ tenantId, stationId: st.id, bankAccountId: posBank, terminalId: st.posTerminal, label: `${st.seed.name} POS 1`, acquirer: "Zenith Bank", settlementLagDays: 1 })) });

  const supplierIds = new Map<string, string>();
  for (const d of Object.values(DEPOTS)) {
    if (supplierIds.has(d.supplier)) continue;
    const id = randomUUID();
    supplierIds.set(d.supplier, id);
    await db.supplier.create({ data: { id, tenantId, name: d.supplier, supplierType: d.supplierType, email: `orders@${d.supplier.toLowerCase().replace(/[^a-z]+/g, "-")}.${"opstrack.test"}`, phone: phone(rng), state: d.state, contactPerson: d.supplier.startsWith("NNPC") ? "Depot sales desk" : "Marketer relations", contactPhone: phone(rng) } });
  }
  await db.depot.createMany({ data: Object.values(DEPOTS).map((d) => ({ tenantId, name: d.name, country: "NG", state: d.state, lga: d.lga, latitude: d.lat, longitude: d.lng })) });

  // ── Credit clients ───────────────────────────────────────────────────────
  const clients: ClientRow[] = [];
  for (const c of CLIENTS) {
    const id = randomUUID();
    const emailHost = `${c.key}.${"opstrack.test"}`;
    await db.client.create({
      data: {
        id, tenantId, email: `accounts@${emailHost}`, passwordHash: ctx.passwordHash, firstName: c.contact.first, lastName: c.contact.last, phone: phone(rng), companyName: c.company, rcNumber: c.rcNumber, address: c.address, contactPerson: fullName(c.contact),
        billingModel: c.billing, creditLimit: c.creditLimit, billingCycleDays: 30, paymentTermsDays: c.termsDays, holdAfterDays: 7, accountStage: "ACTIVE", reviewedById: ops.id, reviewedAt: at(days[0], 10),
        tin: `${intBetween(rng, 10000000, 39999999)}-0001`, paymentCode: c.key.toUpperCase().slice(0, 6) + intBetween(rng, 100, 999),
        approvalRequirement: c.kind === "school" ? "OVER_THRESHOLD_ONLY" : "MANAGER_ONLY", approvalThresholdLiters: c.kind === "school" ? 120 : null,
        lowBalanceAlertAmount: c.billing === "PREPAID" ? "750000.00" : null, createdAt: at(days[0], 10),
      },
    });
    logins.push(`accounts@${emailHost} (client portal)`);
    await db.clientMember.create({ data: { tenantId, clientId: id, email: `${emailLocal(c.contact)}@${emailHost}`, fullName: fullName(c.contact), role: "ADMIN", status: "ACTIVE", passwordHash: ctx.passwordHash, invitedById: ops.id } });
    await db.clientStationAccess.createMany({ data: c.stations.map((code) => ({ tenantId, clientId: id, stationId: stations.find((s) => s.seed.code === code)!.id })) });
    const vehicles = c.vehicles.map((v) => ({ id: randomUUID(), plate: v.plate, fuel: v.fuel, perFill: v.perFill, v }));
    await db.clientVehicle.createMany({ data: vehicles.map(({ id: vid, v }) => ({ id: vid, tenantId, clientId: id, plateNumber: v.plate, makeModel: v.makeModel, fuelType: v.fuel, tankCapacity: v.tank, dailyLimitLiters: v.tank })) });
    const drivers = c.drivers.map(() => randomUUID());
    await db.clientDriver.createMany({ data: c.drivers.map((d, k) => ({ id: drivers[k], tenantId, clientId: id, fullName: fullName(d), phone: phone(rng), licenseNumber: `${c.stations[0].slice(3, 5)}${intBetween(rng, 100000, 999999)}${pick(rng, ["AA", "AB", "KD", "FC"])}${intBetween(rng, 10, 99)}` })) });
    clients.push({ id, seed: c, vehicles: vehicles.map(({ id: vid, plate, fuel, perFill }) => ({ id: vid, plate, fuel, perFill })), drivers });
  }

  // ── Prices ───────────────────────────────────────────────────────────────
  const price = (st: StationState, p: Product, i: number) => priceOn(p, i, N) + st.seed.priceOffset;
  const priceControls: Prisma.PriceControlCreateManyInput[] = [];
  const priceChanges: Prisma.PriceChangeCreateManyInput[] = [];
  for (const st of stations) {
    for (const p of PRODUCTS) {
      priceControls.push({ id: randomUUID(), tenantId, organizationId: orgId, stationId: st.id, productType: p, pricePerLiter: price(st, p, 0), effectiveFrom: at(days[0], 5, 30) });
      for (const d of priceChangeDays(p, N)) {
        if (d <= 0 || d >= N) continue;
        const day = days[d];
        const prev = price(st, p, d - 1);
        const next = price(st, p, d);
        if (prev === next) continue;
        const pcId = randomUUID();
        priceControls.push({ id: pcId, tenantId, organizationId: orgId, stationId: st.id, productType: p, pricePerLiter: next, effectiveFrom: at(day, 5, 30) });
        priceChanges.push({
          tenantId, stationId: st.id, productType: p, pricePerLiter: next, previousPrice: prev, deviationPct: r2(((next - prev) / prev) * 100), effectiveFrom: at(day, 5, 30), status: "APPROVED", source: "BULK",
          reason: next > prev ? "Depot price went up; matching the market in the zone." : "Depot price eased; passing it on.", proposedById: ops.id, decidedById: owner.id, decidedAt: at(addDays(day, -1), 18), decisionNote: "Approved.", priceControlId: pcId, createdAt: at(addDays(day, -1), 16),
        });
      }
    }
  }
  await db.priceControl.createMany({ data: priceControls });
  await db.priceChange.createMany({ data: priceChanges });

  // ── Client fills (planned first: they are part of each day's demand) ─────
  const fills: FillPlan[] = [];
  for (const c of clients) {
    const crng = seededRng(childSeed(ctx.seed, 7, clients.indexOf(c)));
    const odo = new Map(c.vehicles.map((v) => [v.id, intBetween(crng, 40_000, 380_000)]));
    days.forEach((day) => {
      const wd = weekday(day);
      if (c.seed.kind === "school" && (wd === 0 || wd === 6)) return;
      if (c.seed.kind === "haulage" && wd === 0 && chance(crng, 0.7)) return;
      const md = day.slice(5);
      if (c.seed.kind === "school" && md >= "12-12") return; // school on holiday
      const count = poisson(crng, c.seed.fillsPerDay);
      for (let k = 0; k < count; k++) {
        const v = pick(crng, c.vehicles);
        const stationCode = pick(crng, c.seed.stations);
        const station = stations.find((s) => s.seed.code === stationCode)!;
        const litres = r2(between(crng, v.perFill[0], v.perFill[1]));
        const o = odo.get(v.id)! + intBetween(crng, 180, 900);
        odo.set(v.id, o);
        fills.push({ id: randomUUID(), client: c, vehicleId: v.id, plate: v.plate, driverId: pick(crng, c.drivers), product: v.fuel, litres, at: at(day, intBetween(crng, 7, 18), intBetween(crng, 0, 59)), station, voided: chance(crng, 0.006), odometer: o });
      }
    });
  }
  const fillsByKey = new Map<string, FillPlan[]>();
  for (const f of fills) {
    const key = `${f.station.id}|${f.product}|${new Date(f.at.getTime() + 3_600_000).toISOString().slice(0, 10)}`;
    fillsByKey.set(key, [...(fillsByKey.get(key) ?? []), f]);
  }

  // ── Day by day ───────────────────────────────────────────────────────────
  const sessions: Prisma.DippingSessionCreateManyInput[] = [];
  const closings: Prisma.DippingClosingCreateManyInput[] = [];
  const sales: Prisma.SalesLogCreateManyInput[] = [];
  const readings: Prisma.TankReadingCreateManyInput[] = [];
  const shifts: Prisma.ShiftLogCreateManyInput[] = [];
  const stationDays: Prisma.StationDayCreateManyInput[] = [];
  const tenders: Prisma.StationDayTenderCreateManyInput[] = [];
  const tickets: Prisma.TicketCreateManyInput[] = [];
  const expenses: Prisma.ExpenseCreateManyInput[] = [];
  const cash: Prisma.CashMovementCreateManyInput[] = [];
  const movements: Prisma.StockMovementCreateManyInput[] = [];
  const waybills: Prisma.WaybillCreateManyInput[] = [];
  const allocations: Prisma.WaybillAllocationCreateManyInput[] = [];
  const discharges: Prisma.WaybillDippingCreateManyInput[] = [];
  const payments: Prisma.TransactionCreateManyInput[] = [];
  const receipts: StationChainResult["receipts"] = [];
  const openingStock: StationChainResult["openingStock"] = [];
  let waybillSeq = 4100;

  const reading = (st: StationState, t: TankState, day: string, kind: "OPENING" | "CLOSING", sourceType: string, sourceId: string, litres: number, cm: number, when: Date, by: string, r: Rng) => {
    const temp = r2(between(r, 26, 34));
    readings.push({ tenantId, stationId: st.id, tankId: t.id, businessDate: dbDate(day), kind, sourceType, sourceId, liters: litres, dipCm: cm, waterCm: 0, waterLiters: 0, temperatureC: temp, liters15: r2(litres * vcf15(t.product, temp)), strappingChartId: t.chartId, recordedById: by, recordedAt: when });
  };

  for (const st of stations) {
    const s = st.seed;
    const srng = seededRng(childSeed(ctx.seed, 2, stations.indexOf(st)));
    // Opening stock: a costed opening allocation the day before the window.
    for (const p of PRODUCTS) {
      const t = st.tanks[p];
      const landed = price(st, p, 0) - DEPOT_DISCOUNT[p];
      const wid = randomUUID();
      waybills.push({ id: wid, tenantId, number: `OPENING-${s.code}-${p}`, productType: p, litersLoaded: t.level, truckPlate: "N/A", driverName: "Opening stock", dispatchedAt: at(addDays(days[0], -1), 18), deliveryDatetime: at(addDays(days[0], -1), 20), supplier: "Opening stock count", recordedById: accounts.id });
      allocations.push({ tenantId, waybillId: wid, stationId: st.id, litersToDispense: t.level, litersReceived: t.level, costPerLiter: landed, transportationCost: 0, status: "COMPLETED", deliveredAt: at(addDays(days[0], -1), 20), arrivalTime: at(addDays(days[0], -1), 20), truckNumberVerified: true, driverVerified: true, waybillVerified: true, matchStatus: "RECONCILED" });
      movements.push({ tenantId, stationId: st.id, tankId: t.id, movementType: "OPENING_BALANCE", productType: p, quantity: t.level, balanceAfter: t.level, notes: "Opening stock count at go-live", recordedById: st.managerId, recordedAt: at(addDays(days[0], -1), 20) });
      openingStock.push({ stationId: st.id, product: p, litres: t.level, value: r2(t.level * landed) });
    }

    let lastShortDay = -10;
    for (let i = 0; i <= N; i++) {
      const isToday = i === N;
      const day = isToday ? today : days[i];
      const daysAgo = N - i;
      const dayId = randomUUID();
      const drng = seededRng(childSeed(ctx.seed, 3, stations.indexOf(st), i));
      const week = Math.floor(i / 7);
      const morning = [st.attendantIds[week % 4], st.attendantIds[(week + 1) % 4]];
      const evening = [st.attendantIds[(week + 2) % 4], st.attendantIds[(week + 3) % 4]];
      const status = isToday ? "OPEN" : daysAgo >= 15 ? "LOCKED" : daysAgo >= 2 ? "APPROVED" : (["SUBMITTED", "UNDER_REVIEW", "APPROVED", "SUBMITTED"] as const)[stations.indexOf(st)];
      const approved = status === "APPROVED" || status === "LOCKED";
      const approver = daysAgo % 3 === 0 ? owner.id : ops.id;
      stationDays.push({
        id: dayId, tenantId, stationId: st.id, businessDate: dbDate(day), status, version: approved ? 4 : isToday ? 1 : 3,
        openedById: st.managerId, openedAt: at(day, 6),
        ...(isToday ? {} : { submittedById: st.managerId, submittedAt: at(day, 21, 40) }),
        ...(status === "UNDER_REVIEW" || approved ? { reviewerId: approver } : {}),
        ...(approved ? { approvedById: approver, approvedAt: new Date(Math.min(at(addDays(day, 1), 9, intBetween(drng, 0, 50)).getTime(), ctx.now.getTime() - 60_000)) } : {}),
        ...(status === "LOCKED" ? { lockedAt: at(addDays(day, 14), 2) } : {}),
        createdAt: at(day, 6),
      });

      if (isToday) {
        for (const p of PRODUCTS) {
          const t = st.tanks[p];
          const sid = randomUUID();
          const { cm } = dipFor(t.points, t.level);
          sessions.push({ id: sid, tenantId, tankId: t.id, stationId: st.id, openingLiters: t.level, pricePerLiter: priceOn(p, N, N) + s.priceOffset, openedAt: at(day, 6), status: "OPEN" });
          reading(st, t, day, "OPENING", "DippingSession", sid, t.level, cm, at(day, 6), st.managerId, drng);
          t.nozzles.forEach((n, k) => shifts.push({ tenantId, nozzleId: n.id, attendantId: morning[k % 2], openingMeter: n.meter, shiftDate: dbDate(day), createdAt: at(day, 6, 5), openNozzleId: n.id }));
        }
        continue;
      }

      let cashExpected = 0;
      let posTotal = 0;
      let transferTotal = 0;
      let clientAccount = 0;
      let voucher = 0;
      for (const p of PRODUCTS) {
        const t = st.tanks[p];
        const ppl = price(st, p, i);
        const opening = t.level;
        const dayFills = (fillsByKey.get(`${st.id}|${p}|${day}`) ?? []).filter((f) => !f.voided);
        const fillLitres = dayFills.reduce((n, f) => n + f.litres, 0);
        let meterLitres = Math.max(0, s.demand[p] * demandFactor(day, p) * (1 + 0.07 * gauss(drng))) + fillLitres;

        // Receipt: reorder when the tank would fall under ~40% today.
        let received = 0;
        let dischargeAt: Date | null = null;
        if (opening - meterLitres < 0.4 * t.capacity) {
          const space = 0.95 * t.capacity - Math.max(0, opening - 0.35 * meterLitres);
          const load = Math.min(33000, Math.floor(space / 1000) * 1000);
          if (load >= 6000) {
            const depotCode = pick(drng, s.supply[p]) as DepotCode;
            const depot = DEPOTS[depotCode];
            const longHaul = depotCode === "DANGOTE";
            const lossPct = between(drng, depot.transitLossPct[0], depot.transitLossPct[1]) / 100;
            const lost = Math.round(load * lossPct);
            received = load - lost;
            const transport = depot.transportPerLitre[s.state] ?? 30;
            const landed = ppl - DEPOT_DISCOUNT[p];
            const costPerLiter = landed - transport;
            const wid = randomUUID();
            const aid = randomUUID();
            dischargeAt = at(day, intBetween(drng, 9, 13), intBetween(drng, 0, 59));
            const dispatched = longHaul ? at(addDays(day, -3), 15) : at(day, 6, 30);
            const plate = pick(drng, TRUCK_PLATES_STATION);
            const driver = pick(drng, DRIVERS_STATION);
            const number = longHaul ? `DPR/LKK/${day.slice(2, 4)}/${(waybillSeq += intBetween(drng, 3, 40))}` : `NNPC/${NNPC_CODE[depotCode]}/${ymd(day).slice(2)}/${(waybillSeq += intBetween(drng, 1, 9))}`;
            waybills.push({
              id: wid, tenantId, number, productType: p, litersLoaded: load, truckPlate: plate, driverName: fullName(driver), driverPhone: phone(drng), dispatchedAt: dispatched, deliveryDatetime: dischargeAt,
              supplier: depot.supplier, depot: depot.name, transportCompany: depot.haulier, loadingTemperatureC: r2(between(drng, 27, 33)), density15: r2(between(drng, DENSITY[p][0], DENSITY[p][1])), recordedById: st.managerId,
            });
            const disputed = lossPct > 0.004;
            allocations.push({
              id: aid, tenantId, waybillId: wid, stationId: st.id, litersToDispense: load, litersReceived: received, costPerLiter, transportationCost: r2(transport * load), status: "COMPLETED",
              arrivalTime: new Date(dischargeAt.getTime() - 40 * 60_000), deliveredAt: dischargeAt, truckNumberVerified: true, driverVerified: true, waybillVerified: true, sealIntact: !disputed, sealNumbers: [`SL${intBetween(drng, 100000, 999999)}`, `SL${intBetween(drng, 100000, 999999)}`],
              arrivalNotes: disputed ? `Short by ${lost} L against the waybill; seal on compartment 2 looked tampered. Haulier notified.` : null, arrivalCheckedById: st.managerId, matchStatus: disputed ? "DISPUTED" : "RECONCILED", matchedAt: dischargeAt, createdAt: dispatched,
            });
            const sold = Math.round(meterLitres * 0.3);
            const before = r2(opening - sold);
            discharges.push({ tenantId, waybillId: wid, waybillAllocationId: aid, tankId: t.id, beforeLiters: before, afterLiters: r2(before + received), recordedById: st.managerId, createdAt: new Date(dischargeAt.getTime() - 20 * 60_000), dischargedAt: dischargeAt, temperatureC: r2(between(drng, 27, 33)), density15: r2(between(drng, DENSITY[p][0], DENSITY[p][1])) });
            movements.push({ tenantId, stationId: st.id, tankId: t.id, movementType: "DELIVERY", productType: p, quantity: received, balanceAfter: r2(before + received), referenceId: aid, referenceType: "WaybillAllocation", notes: `Waybill ${number}`, recordedById: st.managerId, recordedAt: dischargeAt });
            const supplierId = supplierIds.get(depot.supplier)!;
            payments.push({ tenantId, type: "OUTFLOW", category: "SUPPLIER_PAYMENT", paymentType: "FULL_SETTLEMENT", amount: money(load * landed), paymentPurpose: `${p} ${load.toLocaleString("en-NG")} L, waybill ${number}`, description: `${depot.supplier}: ${load.toLocaleString("en-NG")} L ${p} for ${s.name}`, reference: `TRF/${ymd(day)}/${intBetween(drng, 100000, 999999)}`, paymentMethod: "BANK_TRANSFER", organizationId: orgId, stationId: st.id, bankAccountId: collectionsBank, supplierId, createdAt: new Date(Math.max(dispatched.getTime() - 3 * 3_600_000, at(days[0], 7).getTime())) });
            receipts.push({ waybillId: wid, stationId: st.id, supplierId, product: p, loaded: load, received, landed, day });
          }
        }
        if (opening + received - meterLitres < 300) meterLitres = Math.max(0, opening + received - 300); // ran dry: lost sales
        meterLitres = r2(meterLitres);

        // The dip: meter plus a little noise, now and then a real loss.
        let dipNoise = meterLitres * 0.0012 * gauss(drng);
        const anomaly = chance(drng, 0.012) && meterLitres > 1000;
        if (anomaly) dipNoise += meterLitres * between(drng, 0.008, 0.02);
        const closingDip = dipFor(t.points, opening + received - meterLitres - dipNoise);
        const closing = closingDip.litres;
        const dipSales = r2(opening + received - closing);
        t.level = closing;

        const sid = randomUUID();
        const cid = randomUUID();
        const saleId = randomUUID();
        const openCm = dipFor(t.points, opening).cm;
        sessions.push({ id: sid, tenantId, tankId: t.id, stationId: st.id, openingLiters: opening, pricePerLiter: ppl, openedAt: at(day, 6), status: "COMPLETED", completedAt: at(day, 21, 10) });
        closings.push({ id: cid, tenantId, sessionId: sid, closingLiters: closing, reason: "END_OF_DAY", appliedPrice: ppl, recordedAt: at(day, 21, 10), generateddeliveryId: saleId });
        reading(st, t, day, "OPENING", "DippingSession", sid, opening, openCm, at(day, 6), st.managerId, drng);
        reading(st, t, day, "CLOSING", "DippingClosing", cid, closing, closingDip.cm, at(day, 21, 10), st.managerId, drng);
        if (dischargeAt) discharges[discharges.length - 1].sessionId = sid;

        const amount = r2(dipSales * ppl);
        const fillAmount = r2(dayFills.reduce((n, f) => n + f.litres * ppl, 0));
        for (const f of dayFills) {
          if (f.client.seed.billing === "PREPAID") voucher += r2(f.litres * ppl);
          else clientAccount += r2(f.litres * ppl);
        }
        const retail = Math.max(0, amount - fillAmount);
        const posShare = Math.max(0.1, (POS_SHARE[s.state] ?? 0.35) + 0.04 * gauss(drng)) * (p === "DPK" ? 0.4 : 1);
        const trShare = Math.max(0.05, (TRANSFER_SHARE[s.state] ?? 0.2) + 0.03 * gauss(drng));
        const pos = r2(retail * posShare);
        const transfer = r2(retail * trShare);
        posTotal += pos;
        transferTotal += transfer;
        cashExpected += r2(retail - pos - transfer);
        sales.push({
          id: saleId, tenantId, stationId: st.id, recordedById: st.managerId, productType: p, litersSold: dipSales, pricePerLiter: ppl, amountPos: pos, amountTransfer: transfer, appliedCredit: fillAmount, logDate: dbDate(day),
          status: approved ? "APPROVED" : "PENDING", ...(approved ? { approvedById: approver, approvedAt: new Date(Math.min(at(addDays(day, 1), 9).getTime(), ctx.now.getTime() - 60_000)) } : {}), posBankAccountId: posBank, transferBankAccountId: transferBank, createdAt: at(day, 21, 10),
        });
        movements.push({ tenantId, stationId: st.id, tankId: t.id, movementType: "SALE", productType: p, quantity: -dipSales, balanceAfter: closing, affectsBook: false, referenceId: saleId, referenceType: "SalesLog", recordedById: st.managerId, recordedAt: at(day, 21, 10) });

        // Meter shifts: morning 06:00-14:00, evening 14:00-21:00, split across the nozzles.
        const weights = t.nozzles.map(() => between(drng, 0.7, 1.3));
        const wsum = weights.reduce((a, b) => a + b, 0);
        t.nozzles.forEach((n, k) => {
          const nozzleLitres = (meterLitres * weights[k]) / wsum;
          for (const [part, who, from, to] of [[0.56, morning[k % 2], 6, 14], [0.44, evening[k % 2], 14, 21]] as const) {
            const l = r2(nozzleLitres * part);
            const value = l * ppl;
            shifts.push({
              tenantId, nozzleId: n.id, attendantId: who, openingMeter: n.meter, closingMeter: r2(n.meter + l), litersSold: l,
              declaredCash: money(value * (1 - posShare - trShare)), declaredPos: money(value * posShare), declaredTransfer: money(value * trShare),
              reconciledById: st.managerId, reconciledAt: at(day, to, 20), shiftDate: dbDate(day), createdAt: at(day, from, 2), closedAt: at(day, to, 5),
            });
            n.meter = r2(n.meter + l);
          }
        });

        // Variance exception when dip and meter disagree beyond 0.5%.
        const variance = r2(dipSales - meterLitres);
        if (meterLitres > 0 && Math.abs(variance) / meterLitres > 0.005) {
          const old = daysAgo > 10;
          const pct = r2((variance / meterLitres) * 100);
          tickets.push({
            tenantId, stationId: st.id, raisedById: st.managerId, category: "INVENTORY_VARIANCE", origin: "SYSTEM",
            title: `${p} dip ${variance > 0 ? "short" : "over"} by ${Math.abs(variance).toLocaleString("en-NG")} L (${Math.abs(pct)}%)`,
            description: `Tank ${t.product} Tank 1 on ${day}: dip sales ${dipSales.toLocaleString("en-NG")} L against ${meterLitres.toLocaleString("en-NG")} L on the meters. Tolerance is 0.5%.`,
            status: old ? "CLOSED" : daysAgo > 4 ? "INVESTIGATING" : "OPEN", severity: Math.abs(pct) > 1.5 ? "HIGH" : "MEDIUM", stationDayId: dayId, sourceKey: `variance:${dayId}:${t.id}`,
            ownerId: st.managerId, dueAt: at(addDays(day, 3), 18), createdAt: at(day, 21, 30),
            ...(old ? { resolutionType: pick(drng, ["MEASUREMENT", "LEAK_FIXED", "WRITE_OFF"]), resolvedById: ops.id, resolvedAt: at(addDays(day, 3), 12), verifiedById: owner.id, closedAt: at(addDays(day, 4), 10), remark: pick(drng, ["Re-dipped next morning; reading error on the first dip.", "Weeping joint on the suction line found and fixed by the technician.", "Loss written off after review; meters recalibrated."]) } : {}),
          });
        }
      }

      // Cash count: usually within a few hundred naira, sometimes short.
      let shortOver = r2(Math.round((gauss(drng) * 600) / 50) * 50);
      const short = chance(drng, 0.035) && i - lastShortDay > 6;
      if (short) {
        shortOver = -Math.round(between(drng, 8_000, 65_000) / 500) * 500;
        lastShortDay = i;
      }
      const cashTendered = r2(Math.max(0, cashExpected + shortOver));
      const tenderRows: Array<[Prisma.StationDayTenderCreateManyInput["method"], number, string | null]> = [
        ["CASH", r2(cashTendered * 0.55), "Morning shift drop"],
        ["CASH", r2(cashTendered - r2(cashTendered * 0.55)), "Evening shift drop"],
        ["POS", r2(posTotal), `Terminal ${st.posTerminal}`],
        ["TRANSFER", r2(transferTotal), "Transfers to Access Bank collections"],
        ["CLIENT_ACCOUNT", r2(clientAccount), "Credit client fills"],
        ["VOUCHER", r2(voucher), "Prepaid client fills"],
      ];
      tenderRows.forEach(([method, amount, note], k) => {
        if (amount > 0) tenders.push({ tenantId, dayId, method, amount: money(amount), note, reference: method === "POS" ? `Z-REPORT ${ymd(day)}` : null, createdById: st.cashierId, createdAt: at(day, 21, 15 + k) });
      });
      if (short) {
        const who = pick(drng, [...morning, ...evening]);
        const old = daysAgo > 10;
        tickets.push({
          tenantId, stationId: st.id, raisedById: st.cashierId, category: "CASH_DISCREPANCY", origin: "SYSTEM",
          title: `Cash short by ₦${Math.abs(shortOver).toLocaleString("en-NG")}`, description: `Counted cash for ${day} came to ₦${cashTendered.toLocaleString("en-NG")} against ₦${r2(cashExpected).toLocaleString("en-NG")} expected.`,
          status: old ? "RESOLVED" : "OPEN", severity: Math.abs(shortOver) > 40_000 ? "HIGH" : "MEDIUM", stationDayId: dayId, sourceKey: `cash-short:${dayId}`, ownerId: st.managerId, dueAt: at(addDays(day, 2), 18),
          chargedToId: who, chargedAmount: money(Math.abs(shortOver)), createdAt: at(day, 21, 45),
          ...(old ? { resolutionType: "CHARGED_TO_STAFF", resolvedById: st.managerId, resolvedAt: at(addDays(day, 2), 15), remark: "Attendant accepted the shortage; to be recovered from salary in two parts." } : {}),
        });
      }
      // Lodgement of the day's cash the next morning (the latest day's cash is still in the safe).
      if (daysAgo >= 2 && cashTendered > 0) {
        const confirmed = daysAgo >= 3;
        cash.push({ tenantId, stationId: st.id, type: "LODGEMENT", status: confirmed ? "CONFIRMED" : "RECORDED", amount: money(cashTendered), occurredAt: at(addDays(day, 1), 11, intBetween(drng, 0, 59)), bankAccountId: collectionsBank, reference: `LDG-${s.code}-${ymd(day)}`, note: `Cash for ${day}`, recordedById: st.cashierId, ...(confirmed ? { decidedById: accounts.id, decidedAt: at(addDays(day, 2), 10), decisionNote: "Seen on the Jaiz statement." } : {}), createdAt: at(addDays(day, 1), 11) });
      }

      // Expenses.
      const exp = (category: Prisma.ExpenseCreateManyInput["category"], amount: number, description: string, method: "CASH" | "BANK_TRANSFER" = "CASH") => {
        const pending = daysAgo <= 2;
        expenses.push({ tenantId, context: "STATION", stationId: st.id, category, paymentMethod: method, amount: money(amount), description, status: pending ? "PENDING" : "APPROVED", bankAccountId: method === "CASH" ? null : collectionsBank, recordedById: st.cashierId, ...(pending ? {} : { approvedById: amount > 150_000 ? ops.id : st.managerId }), createdAt: at(day, intBetween(drng, 10, 17), intBetween(drng, 0, 59)) });
      };
      if (i % 3 === stations.indexOf(st) % 3) {
        const litres = intBetween(drng, 60, 180);
        exp("FUEL_FOR_GEN", litres * price(st, "AGO", i), `Diesel for the 60 kVA generator (${litres} L) during the grid outage`);
      }
      const dom = +day.slice(8, 10);
      if (dom === 5) {
        exp("UTILITIES", Math.round(between(drng, 210_000, 390_000) / 100) * 100, `${ELECTRIC[s.state] ?? "Electricity"} bill for the month`, "BANK_TRANSFER");
        exp("OTHER", Math.round(between(drng, 25_000, 40_000) / 500) * 500, "Waste disposal and sanitation levy", "BANK_TRANSFER");
      }
      if (dom === 8) exp("STATIONERY", Math.round(between(drng, 14_000, 42_000) / 100) * 100, "Receipt booklets, shift sheets and printer paper");
      if (dom === 1) exp("OTHER", 35_000, "Monthly levy to the community vigilante");
      if (chance(drng, 0.05)) exp("MAINTENANCE", Math.round(between(drng, 35_000, 280_000) / 500) * 500, pick(drng, ["Replaced nozzle hose on Pump 2", "Pump calibration check with 20 L measure", "Canopy light fittings replaced", "Generator servicing: oil and filters", "Fixed leaking fill-point cap", "Forecourt drainage cleared", "POS terminal power adapter replaced"]));
    }
    // Equipment faults spread over the window.
    for (let k = 0; k < 3; k++) {
      const i = intBetween(srng, 5, N - 1);
      const daysAgo = N - i;
      const p = pick(srng, PRODUCTS);
      const n = pick(srng, st.tanks[p].nozzles);
      const old = daysAgo > 7;
      tickets.push({
        tenantId, stationId: st.id, raisedById: pick(srng, st.attendantIds), category: "EQUIPMENT_FAULT", origin: "MOBILE",
        title: `${n.name}: ${pick(srng, ["meter display blank", "slow delivery", "nozzle not cutting off", "hose leaking at the swivel"])}`,
        description: `Reported during the morning shift on ${days[i]}. Nozzle taken out of use until the technician checks it.`,
        status: old ? "CLOSED" : "OPEN", severity: "MEDIUM", pumpId: n.pumpId, nozzleId: n.id, ownerId: st.managerId, dueAt: at(addDays(days[i], 2), 18), createdAt: at(days[i], 8, 15),
        ...(old ? { resolutionType: "REPAIRED", resolvedById: st.managerId, resolvedAt: at(addDays(days[i], 1), 16), closedAt: at(addDays(days[i], 2), 9), remark: "Technician from the pump vendor fixed it." } : {}),
      });
    }
  }
  // A rejected and a voided expense, so those states show.
  const firstStation = stations[0];
  expenses.push({ tenantId, context: "STATION", stationId: firstStation.id, category: "MAINTENANCE", paymentMethod: "CASH", amount: "85000.00", description: "Generator servicing (duplicate of an earlier claim)", status: "REJECTED", recordedById: firstStation.cashierId, approvedById: firstStation.managerId, createdAt: at(days[N - 20], 15) });
  expenses.push({ tenantId, context: "STATION", stationId: firstStation.id, category: "OTHER", paymentMethod: "CASH", amount: "60000.00", description: "Staff end-of-month refreshment", status: "VOIDED", recordedById: firstStation.cashierId, approvedById: firstStation.managerId, voidedAt: at(days[N - 30], 12), voidedById: ops.id, voidReason: "Booked on the wrong station; re-entered on AP-KN-02.", createdAt: at(days[N - 31], 15) });

  await insert(waybills, (data) => db.waybill.createMany({ data }));
  await insert(allocations, (data) => db.waybillAllocation.createMany({ data }));
  await insert(sessions, (data) => db.dippingSession.createMany({ data }));
  await insert(discharges, (data) => db.waybillDipping.createMany({ data }));
  await insert(sales, (data) => db.salesLog.createMany({ data }));
  await insert(closings, (data) => db.dippingClosing.createMany({ data }));
  await db.$executeRaw`UPDATE "sales_logs" s SET "dippingClosingId" = c."id" FROM "dipping_closings" c WHERE c."generateddeliveryId" = s."id" AND s."tenantId" = ${tenantId}`;
  await insert(readings, (data) => db.tankReading.createMany({ data }));
  await insert(shifts, (data) => db.shiftLog.createMany({ data }));
  await insert(stationDays, (data) => db.stationDay.createMany({ data }));
  await insert(tenders, (data) => db.stationDayTender.createMany({ data }));
  await insert(tickets, (data) => db.ticket.createMany({ data }));
  await insert(expenses, (data) => db.expense.createMany({ data }));
  await insert(cash, (data) => db.cashMovement.createMany({ data }));
  await insert(movements, (data) => db.stockMovement.createMany({ data }));
  await insert(payments, (data) => db.transaction.createMany({ data }));
  for (const st of stations) for (const p of PRODUCTS) await db.tank.update({ where: { id: st.tanks[p].id }, data: { currentLiters: st.tanks[p].level, temperature: 29.5 } });

  await writeClientBooks(ctx, tenantId, fills, ops.id, price);

  return { tenantId, ownerId: owner.id, receipts, openingStock, floats: stations.map((st) => ({ stationId: st.id, amount: 150_000 })), logins };
}

/** Fills, monthly invoices, payments and the wallet ledger for the credit clients. */
async function writeClientBooks(ctx: SeedCtx, tenantId: string, fills: FillPlan[], issuerId: string, price: (st: StationState, p: Product, i: number) => number) {
  const { db, days, now } = ctx;
  const rng = seededRng(childSeed(ctx.seed, 9));
  const dayIndex = new Map(days.map((d, i) => [d, i]));
  const lagosDay = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);
  const orders: Prisma.ClientFuelOrderCreateManyInput[] = [];
  const priced = fills.map((f) => {
    const i = dayIndex.get(lagosDay(f.at)) ?? 0;
    const ppl = price(f.station, f.product, i);
    return { ...f, ppl, total: r2(f.litres * ppl) };
  });
  for (const f of priced) {
    orders.push({
      id: f.id, tenantId, stationId: f.station.id, clientId: f.client.id, vehicleId: f.vehicleId, driverId: f.driverId, productType: f.product, liters: f.litres, pricePerLiter: f.ppl, totalAmount: money(f.total),
      managerId: f.station.managerId, status: f.voided ? "VOIDED" : "DISPENSED", odometerReading: f.odometer, authMethod: "DRIVER_CODE", decidedAt: f.at, dispensedAt: f.at, createdAt: new Date(f.at.getTime() - 5 * 60_000),
      ...(f.voided ? { voidedAt: new Date(f.at.getTime() + 2 * 3_600_000), voidedById: f.station.managerId, voidReason: "Wrong vehicle captured; re-entered on the right plate." } : {}),
    });
  }
  await insert(orders, (data) => db.clientFuelOrder.createMany({ data }));

  const invoices: Prisma.ClientInvoiceCreateManyInput[] = [];
  const lines: Prisma.ClientInvoiceLineCreateManyInput[] = [];
  const invPayments: Prisma.ClientInvoicePaymentCreateManyInput[] = [];
  const wallet: Prisma.ClientWalletLedgerCreateManyInput[] = [];
  let invoiceNo = 0;
  let refSeq = 0;
  const thisMonth = lagosDay(now).slice(0, 7);
  const byClient = new Map<string, typeof priced>();
  for (const f of priced) if (!f.voided) byClient.set(f.client.id, [...(byClient.get(f.client.id) ?? []), f]);

  // Invoices are numbered in issue order across clients, so collect them first.
  type Inv = { client: ClientRow; month: string; fills: typeof priced; issuedAt: Date; total: number };
  const toIssue: Inv[] = [];
  for (const [, list] of byClient) {
    const c = list[0].client;
    if (c.seed.billing !== "POSTPAID") continue;
    const months = [...new Set(list.map((f) => lagosDay(f.at).slice(0, 7)))].sort();
    for (const m of months) {
      if (m >= thisMonth) continue;
      const mf = list.filter((f) => lagosDay(f.at).slice(0, 7) === m);
      const [y, mo] = m.split("-").map(Number);
      const next = mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, "0")}-01`;
      toIssue.push({ client: c, month: m, fills: mf, issuedAt: at(addDays(next, intBetween(rng, 0, 2)), 10), total: r2(mf.reduce((n, f) => n + f.total, 0)) });
    }
  }
  toIssue.sort((a, b) => a.issuedAt.getTime() - b.issuedAt.getTime());

  type Event = { at: Date; clientId: string; kind: "fill" | "pay" | "deposit"; amount: number; ref: string; desc: string; invoiceId?: string };
  const events: Event[] = [];
  for (const f of priced) if (!f.voided) events.push({ at: f.at, clientId: f.client.id, kind: "fill", amount: f.total, ref: f.id, desc: `${f.product} ${f.litres} L at ${f.station.seed.name}` });

  const lateCount = new Map<string, number>();
  for (const inv of toIssue) {
    const c = inv.client;
    const id = randomUUID();
    invoiceNo++;
    const number = `INV-${String(invoiceNo).padStart(6, "0")}`;
    const dueAt = new Date(inv.issuedAt.getTime() + c.seed.termsDays * 86_400_000);
    const [y, mo] = inv.month.split("-").map(Number);
    const periodStart = new Date(Date.UTC(y, mo - 1, 1));
    const periodEnd = new Date(Date.UTC(y, mo, 0, 23, 59, 59));
    // How this client pays.
    const plan: Array<{ at: Date; amount: number }> = [];
    const later = toIssue.filter((x) => x.client.id === c.id && x.issuedAt > inv.issuedAt).length;
    if (c.seed.payer === "prompt") plan.push({ at: new Date(dueAt.getTime() - intBetween(rng, 2, 8) * 86_400_000), amount: inv.total });
    else if (c.seed.payer === "slow") {
      plan.push({ at: new Date(dueAt.getTime() + 5 * 86_400_000), amount: r2(inv.total * 0.6) });
      plan.push({ at: new Date(dueAt.getTime() + 26 * 86_400_000), amount: r2(inv.total - r2(inv.total * 0.6)) });
    } else if (later >= 2) plan.push({ at: new Date(dueAt.getTime() + 20 * 86_400_000), amount: inv.total });
    else lateCount.set(c.id, (lateCount.get(c.id) ?? 0) + 1);
    let paid = 0;
    let paidAt: Date | null = null;
    for (const p of plan) {
      if (p.at >= now) continue;
      const ref = `NIP/${p.at.toISOString().slice(2, 10).replaceAll("-", "")}/${intBetween(rng, 1000, 9999)}${String(++refSeq).padStart(4, "0")}`;
      paid = r2(paid + p.amount);
      paidAt = p.at;
      invPayments.push({ tenantId, invoiceId: id, reference: ref, amount: money(p.amount), createdAt: p.at });
      events.push({ at: p.at, clientId: c.id, kind: "pay", amount: p.amount, ref, desc: `Payment for ${number}`, invoiceId: id });
    }
    const status = paid >= inv.total ? "PAID" : paid > 0 ? "PART_PAID" : dueAt < now ? "OVERDUE" : "ISSUED";
    invoices.push({ id, tenantId, clientId: c.id, invoiceNumber: number, periodStart, periodEnd, subtotal: money(inv.total), vatAmount: "0.00", totalAmount: money(inv.total), amountPaid: money(paid), status, issuedAt: inv.issuedAt, issuedById: issuerId, dueAt, paidAt: status === "PAID" ? paidAt : null, remindersSent: status === "OVERDUE" ? 2 : 0, lastReminderAt: status === "OVERDUE" ? new Date(dueAt.getTime() + 7 * 86_400_000) : null, createdAt: inv.issuedAt });
    for (const f of inv.fills) lines.push({ tenantId, invoiceId: id, fuelOrderId: f.id, dispensedAt: f.at, description: `${f.product} for ${f.plate} at ${f.station.seed.name}`, productType: f.product, liters: f.litres, pricePerLiter: f.ppl, amount: money(f.total), vatRate: 0, vatAmount: 0 });
  }
  // Prepaid clients: deposits whenever the balance runs low.
  for (const [clientId, list] of byClient) {
    const c = list[0].client;
    if (c.seed.billing !== "PREPAID") continue;
    let bal = 0;
    const sorted = [...list].sort((a, b) => a.at.getTime() - b.at.getTime());
    const topUp = (when: Date, amount: number) => {
      const ref = `NIP/${when.toISOString().slice(2, 10).replaceAll("-", "")}/${intBetween(rng, 1000, 9999)}${String(++refSeq).padStart(4, "0")}`;
      events.push({ at: when, clientId, kind: "deposit", amount, ref, desc: "Wallet top-up by bank transfer" });
      bal += amount;
    };
    topUp(at(days[0], 9), 3_000_000);
    for (const f of sorted) {
      if (bal - f.total < 600_000) topUp(new Date(f.at.getTime() - 3 * 3_600_000), 2_500_000);
      bal -= f.total;
    }
  }

  // Wallet ledger in time order, with running balances (debt for postpaid, deposit for prepaid).
  events.sort((a, b) => a.at.getTime() - b.at.getTime());
  const debt = new Map<string, number>();
  const deposit = new Map<string, number>();
  const model = new Map(priced.map((f) => [f.client.id, f.client.seed.billing]));
  for (const e of events) {
    const prepaid = model.get(e.clientId) === "PREPAID";
    if (prepaid) {
      const before = deposit.get(e.clientId) ?? 0;
      const after = r2(e.kind === "deposit" ? before + e.amount : before - e.amount);
      deposit.set(e.clientId, after);
      wallet.push({ tenantId, clientId: e.clientId, type: e.kind === "deposit" ? "DEPOSIT" : "FUEL_DISPENSE", amount: money(e.amount), balanceBefore: money(before), balanceAfter: money(after), reference: e.ref, description: e.desc, createdAt: e.at });
    } else {
      const before = debt.get(e.clientId) ?? 0;
      const after = r2(e.kind === "fill" ? before + e.amount : before - e.amount);
      debt.set(e.clientId, after);
      wallet.push({ tenantId, clientId: e.clientId, type: e.kind === "fill" ? "FUEL_DISPENSE" : "INVOICE_PAYMENT", amount: money(e.amount), balanceBefore: money(before), balanceAfter: money(after), reference: e.ref, description: e.desc, createdAt: e.at });
    }
  }
  await insert(invoices, (data) => db.clientInvoice.createMany({ data }));
  await insert(lines, (data) => db.clientInvoiceLine.createMany({ data }));
  await insert(invPayments, (data) => db.clientInvoicePayment.createMany({ data }));
  await insert(wallet, (data) => db.clientWalletLedger.createMany({ data }));
  if (invoiceNo) await db.clientInvoiceCounter.create({ data: { tenantId, last: invoiceNo } });
  const overdue = new Set(invoices.filter((i) => i.status === "OVERDUE").map((i) => i.clientId));
  for (const clientId of new Set(priced.map((f) => f.client.id))) {
    await db.client.update({
      where: { id: clientId },
      data: {
        outstandingDebt: money(Math.max(0, debt.get(clientId) ?? 0)),
        depositBalance: money(Math.max(0, deposit.get(clientId) ?? 0)),
        ...(overdue.has(clientId) ? { creditHoldAt: now, creditHoldSource: "AUTO", creditHoldReason: "An invoice is 7 or more days overdue." } : {}),
      },
    });
  }
}
