/**
 * D-04 demo seed: "Sahel Haulage Logistics", a Kano haulier that buys product
 * at Dangote (Lekki) and Port Harcourt and delivers it to stations and
 * distributors in Kano, Kaduna and Abuja, on its own trucks and on two
 * subcontracted transporters. Writes masters, then simulates each truck's
 * trips (depot queue, transit, waiting at the destination, return), with
 * orders, supplier and customer payments, driver cash, incidents, truck
 * maintenance and settlements for the subcontracted trips. Settlements use
 * the one settlement formula (`settleTrip`).
 */
import { randomUUID } from "node:crypto";
import type { Prisma } from "../../lib/generated/prisma/client";
import { ALL_FLEET_PERMISSION_KEYS } from "../../lib/auth/permissions";
import { SETTLEMENT_TRIP_INCLUDE, settleTrip } from "../../lib/fleet/settlement";
import { parseTenantSettings } from "../../lib/tenant/settings";
import {
  FLEET_BANKS,
  FLEET_COMPANY,
  FLEET_CUSTOMERS,
  FLEET_SLUG,
  FLEET_STAFF,
  FLEET_SUPPLIERS,
  LANES,
  PLACES,
  TRANSPORTERS,
  TRUCKS,
  type LaneCode,
  type PlaceCode,
  type Product,
} from "./data";
import { addDays, at, between, chance, childSeed, dbDate, fullName, gauss, intBetween, money, phone, pick, priceOn, r2, seededRng } from "./helpers";
import type { SeedCtx } from "./station-chain";

export type FleetResult = { tenantId: string; ownerId: string; logins: string[] };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const CHUNK = 2000;
async function insert<T>(rows: T[], write: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += CHUNK) await write(rows.slice(i, i + CHUNK));
}

const OPS_PERMS = ALL_FLEET_PERMISSION_KEYS.filter((k) => !k.endsWith("settings:write") && !k.startsWith("tenant.users") && !k.startsWith("tenant.roles"));
const DISPATCH_PERMS = ALL_FLEET_PERMISSION_KEYS.filter((k) => /fleet(:|\.transports|\.trucks|\.drivers|\.orders|\.customers:read|\.notifications)/.test(k));

const DIESEL_PER_KM = 0.48; // litres per km loaded
const DIESEL_PRICE = 1250;

export async function seedFleet(ctx: SeedCtx): Promise<FleetResult> {
  const { db, days, today, now } = ctx;
  const rng = seededRng(childSeed(ctx.seed, 20));
  const N = days.length;
  const start = at(days[0], 7);
  const tenantId = randomUUID();
  const orgId = randomUUID();
  const host = FLEET_COMPANY.emailHost;
  const logins: string[] = [];
  const staff = FLEET_STAFF.map((p) => ({ ...p, id: randomUUID() }));
  const owner = staff.find((s) => s.role === "owner")!;
  const ops = staff.find((s) => s.role === "ops")!;
  const accounts = staff.find((s) => s.role === "accounts")!;
  const dispatch = staff.find((s) => s.role === "dispatch")!;

  await db.tenant.create({
    data: {
      id: tenantId, slug: FLEET_SLUG, name: FLEET_COMPANY.name, ownerUserId: owner.id, companyEmail: `info@${host}`, companyPhone: phone(rng),
      addressLine1: FLEET_COMPANY.address, city: FLEET_COMPANY.city, region: FLEET_COMPANY.region, country: "NG", activeModules: ["FLEET"],
      trialDays: 30, trialStartedAt: at(today, 9), trialEndsAt: at(addDays(today, 30), 23, 59), ledgerCutoverDate: dbDate(days[0]),
      notes: "demo-seed: D-04 synthetic demo workspace (fleet and haulage).",
    },
  });
  await db.organization.create({ data: { id: orgId, tenantId, name: "Sahel Haulage Head Office", slug: "head-office", type: "INTERNAL", companyEmail: `info@${host}`, address: FLEET_COMPANY.address, state: "Kano", lga: "Fagge", contactPerson: fullName(owner), contactPhone: phone(rng), contactPosition: "Chief Executive" } });
  await db.tenantModule.create({ data: { tenantId, module: "FLEET", status: "ACTIVE", enabledAt: at(today, 9) } });
  if (ctx.trialPlanVersionId) await db.billingSubscription.create({ data: { tenantId, planVersionId: ctx.trialPlanVersionId, status: "TRIALING", trialEndsAt: at(addDays(today, 30), 23, 59) } });
  await db.tenantUser.createMany({
    data: staff.map((s) => ({
      id: s.id, tenantId, email: `${s.email}@${host}`, passwordHash: ctx.passwordHash, mustChangePassword: false, firstName: s.first, lastName: s.last, otherName: s.other ?? null, phone: phone(rng), organizationId: orgId,
      isOwner: s.role === "owner", activeModules: ["FLEET" as const], fleetPermissions: s.role === "owner" ? ALL_FLEET_PERMISSION_KEYS : s.role === "dispatch" ? DISPATCH_PERMS : OPS_PERMS,
      approvalLimit: s.role === "ops" ? "10000000.00" : s.role === "accounts" ? "5000000.00" : null, createdAt: start, lastLoginAt: at(addDays(today, -1), 8, 30),
    })),
  });
  for (const s of staff) logins.push(`${s.email}@${host}`);

  const bankIds = FLEET_BANKS.map(() => randomUUID());
  await db.bankAccount.createMany({ data: FLEET_BANKS.map((b, k) => ({ id: bankIds[k], tenantId, organizationId: orgId, scope: "FLEET" as const, accountName: `${FLEET_COMPANY.name} - ${b.label}`, accountNumber: b.accountNumber, bankName: b.bankName, bankCode: b.bankCode, showToClients: k === 1 })) });
  const [opsBank, collectionsBank] = bankIds;

  // ── Masters ──────────────────────────────────────────────────────────────
  const transporterIds = Object.fromEntries(TRANSPORTERS.map((t) => [t.key, randomUUID()])) as Record<string, string>;
  await db.transporter.createMany({
    data: TRANSPORTERS.map((t) => ({ id: transporterIds[t.key], tenantId, name: t.name, email: `dispatch@${t.key}.opstrack.test`, phone: phone(rng), registrationNumber: t.rc, businessType: "Limited liability company", contactPerson: fullName(t.contact), contactPhone: phone(rng), contactPosition: "Fleet manager", state: t.state, ownership: t.ownership, createdAt: start })),
  });
  const trucks = TRUCKS.map((t) => ({ ...t, id: randomUUID(), driverId: randomUUID() }));
  await db.truck.createMany({ data: trucks.map((t) => ({ id: t.id, tenantId, transporterId: transporterIds[t.transporter], name: t.plate, truckNumber: t.plate.replaceAll(" ", ""), plateNumber: t.plate, truckBrand: t.brand, model: t.model, truckType: "Tanker", fuelType: "AGO", capacityLiters: t.capacity, createdAt: start })) });
  await db.driver.createMany({
    data: trucks.map((t, k) => ({
      id: t.driverId, tenantId, transporterId: transporterIds[t.transporter], firstName: t.driver.first, lastName: t.driver.last, phone: phone(rng),
      licenseNumber: `${t.plate.slice(0, 3)}${intBetween(rng, 10000, 99999)}${pick(rng, ["AA", "AB", "BC"])}${intBetween(rng, 10, 99)}`,
      // One licence runs out next month so the compliance alert has something to show.
      licenseExpiryDate: dbDate(k === 2 ? addDays(today, 24) : addDays(today, intBetween(rng, 120, 900))), createdAt: start,
    })),
  });
  const supplierIds = { dangote: randomUUID(), phrc: randomUUID() };
  await db.supplier.createMany({ data: (Object.keys(FLEET_SUPPLIERS) as Array<keyof typeof FLEET_SUPPLIERS>).map((k) => ({ id: supplierIds[k], tenantId, name: FLEET_SUPPLIERS[k].name, supplierType: FLEET_SUPPLIERS[k].type, email: `sales@${k}.opstrack.test`, phone: phone(rng), state: FLEET_SUPPLIERS[k].state, contactPerson: fullName(FLEET_SUPPLIERS[k].contact), contactPhone: phone(rng) })) });
  const depotIds = { LEKKI: randomUUID(), ELEME: randomUUID() };
  await db.depot.createMany({ data: (["LEKKI", "ELEME"] as const).map((k) => ({ id: depotIds[k], tenantId, name: PLACES[k].name, country: "NG", state: PLACES[k].state, latitude: PLACES[k].lat, longitude: PLACES[k].lng })) });
  const placeIds = Object.fromEntries((Object.keys(PLACES) as PlaceCode[]).map((k) => [k, randomUUID()])) as Record<PlaceCode, string>;
  await db.location.createMany({
    data: (Object.keys(PLACES) as PlaceCode[]).map((k) => ({ id: placeIds[k], tenantId, kind: PLACES[k].kind, name: PLACES[k].name, matchKey: PLACES[k].name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(), aliases: PLACES[k].aliases, depotId: k === "LEKKI" || k === "ELEME" ? depotIds[k] : null, state: PLACES[k].state, latitude: PLACES[k].lat, longitude: PLACES[k].lng })),
  });
  const laneIds = Object.fromEntries((Object.keys(LANES) as LaneCode[]).map((k) => [k, randomUUID()])) as Record<LaneCode, string>;
  await db.lane.createMany({ data: (Object.keys(LANES) as LaneCode[]).map((k) => ({ id: laneIds[k], tenantId, originId: placeIds[LANES[k].from], destinationId: placeIds[LANES[k].to], distanceKm: LANES[k].km, standardTransitHours: LANES[k].transitH, demurrageFreeHours: LANES[k].freeH, demurrageRatePerDay: LANES[k].demurragePerDay })) });
  const customers = FLEET_CUSTOMERS.map((c) => ({ ...c, id: randomUUID() }));
  await db.customer.createMany({ data: customers.map((c) => ({ id: c.id, tenantId, name: c.name, email: `accounts@${c.name.toLowerCase().replace(/[^a-z]+/g, "-").replace(/-+$/, "")}.opstrack.test`, phone: phone(rng), address: c.address, state: PLACES[c.place].state, contactPerson: fullName(c.contact), contactPhone: phone(rng), contactPosition: "Procurement", createdAt: start })) });

  // ── Trips ────────────────────────────────────────────────────────────────
  const orders: Prisma.OrderCreateManyInput[] = [];
  const transports: Prisma.TransportCreateManyInput[] = [];
  const deliveries: Prisma.DeliveryCreateManyInput[] = [];
  const txns: Prisma.TransactionCreateManyInput[] = [];
  const cashLines: Prisma.TripCashLineCreateManyInput[] = [];
  const cashSettlements: Prisma.TripCashSettlementCreateManyInput[] = [];
  const lossLogs: Prisma.TransportLossLogCreateManyInput[] = [];
  const incidents: Prisma.TripIncidentCreateManyInput[] = [];
  const expenses: Prisma.ExpenseCreateManyInput[] = [];
  const maintenance: Prisma.TruckMaintenanceHistoryCreateManyInput[] = [];
  const customerDebt = new Map<string, number>();
  let orderSeq = 0;
  const lanes = Object.keys(LANES) as LaneCode[];
  type Trip = { id: string; truck: (typeof trucks)[number]; completedAt: Date | null; external: boolean };
  const trips: Trip[] = [];
  const dayIndexOf = (d: Date) => Math.max(0, Math.min(N - 1, Math.floor((d.getTime() - start.getTime()) / DAY)));

  for (const truck of trucks) {
    const trng = seededRng(childSeed(ctx.seed, 21, trucks.indexOf(truck)));
    const external = truck.transporter !== "own";
    let cursor = new Date(start.getTime() + intBetween(trng, 0, 96) * HOUR);
    let lastService = cursor;
    while (cursor < now) {
      const laneCode = chance(trng, 0.8) ? truck.base : pick(trng, lanes);
      const lane = LANES[laneCode];
      const product: Product = chance(trng, 0.75) ? "PMS" : "AGO";
      const loadedAt = new Date(cursor.getTime() + intBetween(trng, 4, 30) * HOUR); // depot queue
      if (loadedAt >= now) break;
      const departedAt = new Date(loadedAt.getTime() + intBetween(trng, 2, 8) * HOUR);
      const breakdown = chance(trng, 0.05);
      const transitH = Math.max(lane.transitH * 0.8, lane.transitH * (1 + 0.15 * gauss(trng))) + (breakdown ? intBetween(trng, 10, 30) : 0);
      const arrivedAt = new Date(departedAt.getTime() + transitH * HOUR);
      const dwellH = chance(trng, 0.3) ? intBetween(trng, 26, 72) : intBetween(trng, 5, 22);
      const completedAt = new Date(arrivedAt.getTime() + dwellH * HOUR);
      const done = completedAt < now;
      const i = dayIndexOf(loadedAt);
      const exDepot = priceOn(product, i, N) - (product === "PMS" ? 128 : 150) - (lane.supplier === "phrc" ? 12 : 0);
      const carried = truck.capacity;
      const lossPct = between(trng, 0.08, 0.38) / 100;
      const lost = done ? Math.round(carried * lossPct) : 0;
      const delivered = done ? carried - lost : null;
      const orderId = randomUUID();
      const transportId = randomUUID();
      orderSeq++;
      const ref = `SO-${loadedAt.toISOString().slice(2, 4)}-${String(orderSeq).padStart(4, "0")}`;
      const supplierId = supplierIds[lane.supplier];
      const orderAt = new Date(loadedAt.getTime() - intBetween(trng, 18, 40) * HOUR);
      orders.push({ id: orderId, tenantId, reference: ref, productType: product, litersOrdered: carried, supplier: FLEET_SUPPLIERS[lane.supplier].name, supplierId, sourceDepot: PLACES[lane.from].name, pricePerLitre: exDepot, loadingCostPerLitre: 3, paymentPaid: money(carried * exDepot), paymentStatus: "CLEARED", status: done ? "COMPLETED" : "IN_TRANSIT", createdAt: orderAt });
      txns.push({ tenantId, type: "OUTFLOW", category: "SUPPLIER_PAYMENT", paymentType: "FULL_SETTLEMENT", amount: money(carried * exDepot), paymentPurpose: `Order ${ref}`, description: `${carried.toLocaleString("en-NG")} L ${product} at ₦${exDepot}/L`, reference: `GTB/${orderAt.toISOString().slice(2, 10).replaceAll("-", "")}/${intBetween(trng, 100000, 999999)}`, paymentMethod: "BANK_TRANSFER", organizationId: orgId, bankAccountId: opsBank, supplierId, orderId, createdAt: orderAt });
      const rate = external ? lane.ratePerLitre : lane.ratePerLitre - 4;
      const arrived = arrivedAt < now;
      transports.push({
        id: transportId, tenantId, orderId, transporterId: transporterIds[truck.transporter], truckId: truck.id, driverId: truck.driverId, destination: PLACES[lane.to].name, originLocationId: placeIds[lane.from], destinationLocationId: placeIds[lane.to], laneId: laneIds[laneCode],
        productType: product, ratePerLiter: rate, litersCarried: carried, litersDelivered: delivered, litersLost: lost, status: done ? "COMPLETED" : "IN_TRANSIT",
        loadedAt, departedAt: departedAt < now ? departedAt : null, arrivedAt: arrived ? arrivedAt : null, completedAt: done ? completedAt : null, comment: breakdown ? "Delayed on the road; see the incident log." : null, createdAt: orderAt,
      });
      // Sale to a buyer at the destination.
      const buyer = pick(trng, customers.filter((c) => c.place === lane.to));
      const sellPpl = exDepot + rate + intBetween(trng, 22, 40);
      const expected = done ? r2(delivered! * sellPpl) : r2(carried * sellPpl);
      let paidIn = 0;
      const deliveryId = randomUUID();
      if (done) {
        const payAt = new Date(completedAt.getTime() + (buyer.payer === "prompt" ? intBetween(trng, 1, 5) : buyer.payer === "slow" ? intBetween(trng, 12, 30) : intBetween(trng, 35, 70)) * DAY);
        if (payAt < now) {
          paidIn = buyer.payer === "slow" && chance(trng, 0.4) ? r2(expected * 0.5) : expected;
          txns.push({ tenantId, type: "INFLOW", category: "CLIENT_PAYMENT", paymentType: paidIn < expected ? "PART_PAYMENT" : "FULL_SETTLEMENT", amount: money(paidIn), paymentPurpose: `Delivery on ${ref}`, reference: `NIP/${payAt.toISOString().slice(2, 10).replaceAll("-", "")}/${intBetween(trng, 10_000_000, 99_999_999)}`, paymentMethod: "BANK_TRANSFER", organizationId: orgId, bankAccountId: collectionsBank, customerId: buyer.id, deliveryId, transportId, orderId, createdAt: payAt });
        }
        customerDebt.set(buyer.id, r2((customerDebt.get(buyer.id) ?? 0) + expected - paidIn));
      }
      deliveries.push({ id: deliveryId, tenantId, organizationId: orgId, customerId: buyer.id, transportId, litersDespatched: carried, litersReceived: delivered, amountPerLiter: sellPpl, totalExpectedAmount: money(expected), paymentReceived: money(paidIn), deliveryType: "CUSTOMER_DROP", status: paidIn >= expected && done ? "CLEARED" : paidIn > 0 ? "PART_PAID" : "UNPAID", createdAt: loadedAt });

      // Driver cash on own trucks: an advance at loading, receipts on the road.
      if (!external) {
        const dieselL = Math.round(lane.km * 2 * DIESEL_PER_KM / 10) * 10;
        const lines: Array<[Prisma.TripCashLineCreateManyInput["kind"], Prisma.TripCashLineCreateManyInput["category"], number, string, number]> = [
          ["ADVANCE", "OTHER", Math.round((dieselL * DIESEL_PRICE + 180_000) / 10_000) * 10_000, "Trip advance (cash and transfer)", 0],
          ["EXPENSE", "DIESEL", dieselL * DIESEL_PRICE, `Diesel ${dieselL} L`, 0.1],
          ["EXPENSE", "TOLLS", lane.km > 900 ? 9_500 : 6_000, "Toll gates", 0.3],
          ["EXPENSE", "UNION_LEVY", intBetween(trng, 12, 30) * 1000, "NURTW / PTD union tickets", 0.4],
          ["EXPENSE", "POLICE", intBetween(trng, 5, 18) * 1000, "Checkpoints", 0.5],
          ["EXPENSE", "FEEDING", intBetween(trng, 25, 45) * 1000, "Driver and motor boy feeding", 0.7],
          ["EXPENSE", "PARKING", intBetween(trng, 3, 8) * 1000, "Overnight park", 0.8],
        ];
        if (breakdown) lines.push(["EXPENSE", "REPAIRS", intBetween(trng, 60, 220) * 1000, "Roadside repair: fan belt and radiator hose", 0.5]);
        let advanced = 0;
        let spent = 0;
        for (const [kind, category, amount, note, when] of lines) {
          const occurredAt = new Date(departedAt.getTime() + when * transitH * HOUR);
          if (occurredAt >= now) continue;
          cashLines.push({ tenantId, transportId, kind, category, amount: money(amount), occurredAt, receiptRef: kind === "EXPENSE" && chance(trng, 0.8) ? `RCPT-${intBetween(trng, 1000, 9999)}` : null, note, recordedById: kind === "ADVANCE" ? accounts.id : `driver-link:${truck.driverId}`, source: kind === "ADVANCE" ? "STAFF" : "DRIVER_LINK", createdAt: occurredAt });
          if (kind === "ADVANCE") advanced += amount;
          else spent += amount;
        }
        if (done && completedAt.getTime() + 2 * DAY < now.getTime()) {
          const balance = advanced - spent;
          cashSettlements.push({ tenantId, transportId, advanced: money(advanced), spent: money(spent), balance: money(balance), missingReceipts: 1, method: balance >= 0 ? "CASH" : "TRANSFER", note: balance >= 0 ? "Driver returned the balance in cash." : "Overspend refunded to the driver by transfer.", settledAt: new Date(completedAt.getTime() + DAY), settledById: accounts.id, status: "SETTLED", createdAt: new Date(completedAt.getTime() + DAY) });
        }
        // Servicing every ~25 days on the road.
        if (loadedAt.getTime() - lastService.getTime() > 25 * DAY) {
          lastService = loadedAt;
          const [desc, cost] = pick(trng, [["Full service: engine oil, filters, grease", 285_000], ["Replaced 4 drive tyres (315/80R22.5)", 1_440_000], ["Brake linings and drums", 410_000], ["Clutch kit and slave cylinder", 690_000], ["Tanker valve and gasket replacement", 175_000]] as const);
          expenses.push({ tenantId, context: "FLEET", truckId: truck.id, category: "MAINTENANCE", paymentMethod: "BANK_TRANSFER", amount: money(cost), description: `${truck.plate}: ${desc}`, status: "APPROVED", bankAccountId: opsBank, recordedById: dispatch.id, approvedById: ops.id, createdAt: new Date(loadedAt.getTime() - 6 * HOUR) });
          maintenance.push({ tenantId, truckId: truck.id, date: dbDate(new Date(loadedAt.getTime() - 6 * HOUR + HOUR).toISOString().slice(0, 10)), description: desc, cost });
        }
      }
      trips.push({ id: transportId, truck, completedAt: done ? completedAt : null, external });
      if (breakdown && arrived) {
        incidents.push({ tenantId, transportId, type: "BREAKDOWN", status: done ? "RESOLVED" : "OPEN", occurredAt: new Date(departedAt.getTime() + transitH * 0.45 * HOUR), location: pick(trng, ["Kotonkarfe, Kogi", "Mokwa, Niger", "Jebba, Kwara", "Lokoja bypass, Kogi", "Kaduna-Zaria expressway"]), description: "Engine overheated; truck parked on the shoulder until the mechanic came.", cost: intBetween(trng, 60, 220) * 1000, reportedById: dispatch.id, ...(done ? { resolvedAt: arrivedAt, resolvedById: ops.id, resolution: "Repaired on site and continued." } : {}), createdAt: new Date(departedAt.getTime() + transitH * 0.45 * HOUR) });
      }
      cursor = new Date(completedAt.getTime() + lane.transitH * 0.85 * HOUR + intBetween(trng, 8, 20) * HOUR);
    }
  }

  // Two notable incidents: an accident with an insured spill, and a leak charged to the transporter.
  const finished = (ext: boolean) => trips.filter((t) => t.external === ext && t.completedAt && t.completedAt.getTime() < now.getTime() - 20 * DAY);
  const accidentTrip = finished(false)[3];
  const leakTrip = finished(true)[2];
  const adjust = (id: string, litres: number) => {
    const t = transports.find((x) => x.id === id)!;
    t.litersLost = Number(t.litersLost) + litres;
    t.litersDelivered = Number(t.litersDelivered) - litres;
    const d = deliveries.find((x) => x.transportId === id)!;
    d.litersReceived = Number(d.litersReceived) - litres;
    // The buyer pays for what arrived: bring the sale, its payment and the debt down with it.
    const before = Number(d.totalExpectedAmount);
    const expected = r2(Number(d.litersReceived) * Number(d.amountPerLiter));
    d.totalExpectedAmount = money(expected);
    const pay = txns.find((x) => x.deliveryId === d.id && x.type === "INFLOW");
    const paidBefore = pay ? Number(pay.amount) : 0;
    const paid = Math.min(paidBefore, expected);
    if (pay) pay.amount = money(paid);
    d.paymentReceived = money(paid);
    d.status = paid >= expected ? "CLEARED" : paid > 0 ? "PART_PAID" : "UNPAID";
    const delta = expected - paid - (before - paidBefore);
    if (d.customerId) customerDebt.set(d.customerId, r2((customerDebt.get(d.customerId) ?? 0) + delta));
    return t;
  };
  if (accidentTrip) {
    const t = adjust(accidentTrip.id, 3800);
    const logId = randomUUID();
    lossLogs.push({ id: logId, tenantId, transportId: t.id!, lossType: "ACCIDENT", lostQuantity: 3800, expensesIncurred: 2_400_000, comment: "Tanker tipped at a bend on the Okene-Lokoja road; one compartment ruptured.", economicImpact: "COMPANY_PNL", source: "MANUAL_LOG", createdAt: t.arrivedAt as Date });
    incidents.push({ tenantId, transportId: t.id!, type: "ACCIDENT", status: "RESOLVED", occurredAt: new Date((t.departedAt as Date).getTime() + 14 * HOUR), location: "Okene-Lokoja road, Kogi", description: "Truck swerved to avoid a broken-down trailer and tipped. Driver unhurt. FRSC report filed; recovery truck hired from Lokoja.", litresLost: 3800, cost: 2_400_000, economicImpact: "COMPANY_PNL", lossLogId: logId, claimStatus: "SETTLED", claimRef: "MTR-26-0418", claimAmount: 4_100_000, recoveredAmount: 2_900_000, reportedById: dispatch.id, resolvedAt: new Date((t.arrivedAt as Date).getTime() + 30 * DAY), resolvedById: ops.id, resolution: "Insurer paid the claim less the excess.", createdAt: new Date((t.departedAt as Date).getTime() + 15 * HOUR) });
  }
  if (leakTrip) {
    const t = adjust(leakTrip.id, 650);
    const logId = randomUUID();
    lossLogs.push({ id: logId, tenantId, transportId: t.id!, lossType: "LEAKAGE", lostQuantity: 650, expensesIncurred: 0, comment: "Dripping outlet valve found at discharge.", economicImpact: "TRANSPORTER_RECOVERY", source: "MANUAL_LOG", createdAt: t.completedAt as Date });
    incidents.push({ tenantId, transportId: t.id!, type: "SPILL", status: "RESOLVED", occurredAt: t.arrivedAt as Date, location: "Discharge point", description: "Outlet valve on compartment 3 leaking; 650 L short at discharge.", litresLost: 650, economicImpact: "TRANSPORTER_RECOVERY", lossLogId: logId, reportedById: dispatch.id, resolvedAt: t.completedAt as Date, resolvedById: ops.id, resolution: "Charged to the transporter in the settlement.", createdAt: t.arrivedAt as Date });
  }

  await insert(orders, (data) => db.order.createMany({ data }));
  await insert(transports, (data) => db.transport.createMany({ data }));
  await insert(deliveries, (data) => db.delivery.createMany({ data }));
  await insert(lossLogs, (data) => db.transportLossLog.createMany({ data }));
  await insert(incidents, (data) => db.tripIncident.createMany({ data }));
  await insert(cashLines, (data) => db.tripCashLine.createMany({ data }));
  await insert(cashSettlements, (data) => db.tripCashSettlement.createMany({ data }));
  await insert(expenses, (data) => db.expense.createMany({ data }));
  await insert(maintenance, (data) => db.truckMaintenanceHistory.createMany({ data }));
  for (const c of customers) await db.customer.update({ where: { id: c.id }, data: { outstandingBalance: money(Math.max(0, customerDebt.get(c.id) ?? 0)) } });

  // Settlements for subcontracted trips (the one formula), approved by someone other than the preparer, then paid.
  const settings = parseTenantSettings({});
  const toSettle = trips.filter((t) => t.external && t.completedAt && t.completedAt.getTime() < now.getTime() - 3 * DAY);
  const loaded = await db.transport.findMany({ where: { tenantId, id: { in: toSettle.map((t) => t.id) } }, include: SETTLEMENT_TRIP_INCLUDE });
  const settlements: Prisma.TripSettlementCreateManyInput[] = [];
  let disputed = false;
  for (const trip of loaded) {
    const meta = toSettle.find((t) => t.id === trip.id)!;
    const { fleet, result } = settleTrip(trip, settings);
    const computedAt = new Date(meta.completedAt!.getTime() + 2 * DAY);
    const approvable = meta.completedAt!.getTime() < now.getTime() - 7 * DAY;
    const dispute = !disputed && !approvable;
    if (dispute) disputed = true;
    const approvedAt = new Date(computedAt.getTime() + 2 * DAY);
    settlements.push({
      tenantId, transportId: trip.id, transporterId: trip.transporterId, status: approvable ? "APPROVED" : dispute ? "DISPUTED" : "COMPUTED", feeGross: result.feeGross, deductionsTotal: result.deductionsTotal, feeNet: result.feeNet,
      lines: { gross: result.gross, deductions: result.deductions } as unknown as Prisma.InputJsonValue, settingsSnapshot: { fleet, originToDepotFee: settings.originToDepotFee } as unknown as Prisma.InputJsonValue,
      computedAt, computedById: accounts.id, ...(approvable ? { approvedAt, approvedById: owner.id } : {}), ...(dispute ? { disputeReason: "Transporter says the shortage was measured before the product settled; asks for a re-dip.", disputedAt: new Date(computedAt.getTime() + DAY) } : {}), createdAt: computedAt,
    });
    const payAt = new Date(approvedAt.getTime() + 3 * DAY);
    if (approvable && result.feeNet > 0 && payAt < now) {
      txns.push({ tenantId, type: "OUTFLOW", category: "TRANSPORT_PAYMENT", paymentType: "FULL_SETTLEMENT", amount: money(result.feeNet), paymentPurpose: "Trip settlement", description: `Haulage on ${trip.destination}`, reference: `GTB/${payAt.toISOString().slice(2, 10).replaceAll("-", "")}/${intBetween(rng, 100000, 999999)}`, paymentMethod: "BANK_TRANSFER", organizationId: orgId, bankAccountId: opsBank, transporterId: trip.transporterId, transportId: trip.id, truckId: trip.truckId, feeLeg: "FULL_TRIP", createdAt: payAt });
    }
  }
  await insert(settlements, (data) => db.tripSettlement.createMany({ data }));
  await insert(txns, (data) => db.transaction.createMany({ data }));
  return { tenantId, ownerId: owner.id, logins };
}

