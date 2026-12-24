import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { ProductType } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hasPermission, type TenantActor } from "@/lib/auth/permissions";
import { findPriceAt } from "@/lib/pricing/current-price";
import { enqueue } from "@/lib/outbox";
import { litresToday, remaining, tenantTimeZone, verifyDriver, type AuthMethod } from "./fuel-authorisation";
import { FILL_DISPENSED_EVENT } from "./fill-receipt";
import { DISPENSE_AUTH } from "./dispense";
import { DEFAULT_POLICY, getTenantPolicy } from "@/lib/tenant/policy";
import type { OfflineFill } from "@opstrack/contracts/sync";

/**
 * COM-005 (`07` W5, offline at the pump): a prepaid client the tenant has
 * switched on gets a signed, short-lived allowance per vehicle. A station
 * device caches the allowances while it is online; offline, the attendant
 * may fuel up to the allowance and the fill is queued as a sync command
 * (`client_fill.offline`). On sync the server checks the signature, records
 * the fill at the allowance's price and moves the money even if that takes
 * the balance below zero (the fuel has already left the pump), and every
 * breach (over the allowance, expired, driver check failed, balance below
 * zero) opens an exception for a person to follow up. Postpaid and credit
 * fills always need a connection.
 */

/** Default allowance lifetime; each tenant sets its own in Settings → Policies (`fills.offlineAllowanceHours`, COM-005). */
export const OFFLINE_ALLOWANCE_TTL_HOURS = DEFAULT_POLICY.fills.offlineAllowanceHours;
/** A capture this long before the allowance was issued means the device clock is wrong. */
const ISSUE_SKEW_MS = 5 * 60_000;

const Payload = z.object({
  v: z.literal(1),
  /** Allowance id: fills under it are summed against `l`. */
  id: z.string(),
  t: z.string(),
  s: z.string(),
  c: z.string(),
  veh: z.string(),
  p: z.enum(["PMS", "AGO", "DPK", "LPG"]),
  /** Max litres and money for this vehicle, and the price per litre. */
  l: z.number(),
  a: z.number(),
  pr: z.number(),
  iat: z.number(),
  exp: z.number(),
});
export type AllowancePayload = z.infer<typeof Payload>;

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET is not set");
  return s;
}
const mac = (body: string) => createHmac("sha256", secret()).update(`offline-allowance:v1:${body}`).digest("base64url");

export function signAllowance(p: AllowancePayload): string {
  const body = Buffer.from(JSON.stringify(p)).toString("base64url");
  return `${body}.${mac(body)}`;
}

/** The payload when the signature is ours, else null. Expiry is judged by the caller (capture time, not now). */
export function readAllowance(token: string): AllowancePayload | null {
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const want = Buffer.from(mac(body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const parsed = Payload.safeParse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const floor2 = (n: number) => Math.floor(n * 100) / 100;

/**
 * What a station device should cache now: per eligible prepaid client, its
 * active drivers and one allowance per active vehicle. Each allowance is
 * capped by the tank, today's vehicle and client limits (tenant time zone)
 * and the prepaid balance at the station's price.
 */
export async function issueOfflineAllowances(tenantId: string, stationId: string, now = new Date()) {
  const station = await prisma.station.findFirst({ where: { id: stationId, tenantId }, select: { id: true } });
  if (!station) throw new DomainError(404, "not_found", "Station not found.");
  const clients = await prisma.client.findMany({
    where: { tenantId, status: "ACTIVE", accountStage: "ACTIVE", billingModel: "PREPAID", offlineAllowance: true, depositBalance: { gt: 0 }, allowedStations: { some: { stationId } } },
    select: {
      id: true,
      companyName: true,
      email: true,
      depositBalance: true,
      dailyMaxLiters: true,
      vehicles: { where: { isActive: true }, select: { id: true, plateNumber: true, fuelType: true, tankCapacity: true, dailyLimitLiters: true } },
      drivers: { where: { isActive: true }, select: { id: true, fullName: true } },
    },
    orderBy: { companyName: "asc" },
  });
  const timeZone = await tenantTimeZone(tenantId);
  const iat = now.getTime();
  const ttlHours = (await getTenantPolicy(tenantId, now)).fills.offlineAllowanceHours;
  const exp = iat + ttlHours * 3_600_000;
  const prices = new Map<ProductType, number | null>();
  const priceOf = async (p: ProductType) => {
    if (!prices.has(p)) prices.set(p, (await findPriceAt(prisma, { tenantId, stationId, productType: p, at: now }))?.pricePerLiter ?? null);
    return prices.get(p) ?? null;
  };

  const out = [];
  for (const c of clients) {
    const balance = Number(c.depositBalance);
    const allowances = [];
    for (const v of c.vehicles) {
      const price = await priceOf(v.fuelType);
      if (!price || price <= 0) continue;
      const used = await litresToday(prisma, { tenantId, clientId: c.id, vehicleId: v.id, timeZone, now });
      const left = remaining({ vehicleDaily: v.dailyLimitLiters === null ? null : Number(v.dailyLimitLiters), clientDaily: c.dailyMaxLiters === null ? null : Number(c.dailyMaxLiters) }, used);
      const caps = [Number(v.tankCapacity), balance / price, left.vehicle, left.client].filter((x): x is number => x !== null);
      const maxLitres = floor2(Math.max(0, Math.min(...caps)));
      if (maxLitres <= 0) continue;
      const payload: AllowancePayload = { v: 1, id: randomUUID(), t: tenantId, s: stationId, c: c.id, veh: v.id, p: v.fuelType, l: maxLitres, a: floor2(maxLitres * price), pr: price, iat, exp };
      allowances.push({ allowanceId: payload.id, vehicleId: v.id, plateNumber: v.plateNumber, productType: v.fuelType, maxLitres, maxAmount: payload.a, pricePerLiter: price, token: signAllowance(payload) });
    }
    if (allowances.length) out.push({ clientId: c.id, name: c.companyName || c.email, drivers: c.drivers, allowances });
  }
  return { stationId, issuedAt: new Date(iat).toISOString(), expiresAt: new Date(exp).toISOString(), clients: out };
}

// ARCH-011: the offline fill schema is part of the shared mobile contracts (sync).
export { OfflineFillInput, type OfflineFill } from "@opstrack/contracts/sync";

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Record a fill pumped offline under an allowance. Refused only when the
 * allowance isn't genuine or doesn't match (station, workspace, driver);
 * otherwise recorded, with breaches raised as one exception. `inTx` lets the
 * sync runner store its result in the same transaction (exactly once).
 */
export async function recordOfflineFill(
  actor: TenantActor,
  input: OfflineFill,
  opts: { capturedAt: Date; commandId: string; inTx?: (tx: Tx, data: unknown) => Promise<void> },
) {
  // Same people who may dispense on client accounts online (SEC-007).
  if (!DISPENSE_AUTH.anyOf.some((k) => hasPermission(actor, k))) throw new DomainError(403, "forbidden", DISPENSE_AUTH.forbiddenMessage);
  const p = readAllowance(input.allowance);
  if (!p || p.t !== actor.tenantId) throw new DomainError(422, "offline_allowance_invalid", "This offline allowance isn't one this workspace issued. The fill was not recorded; record it by hand and check the device.");
  if (p.s !== input.stationId) throw new DomainError(422, "offline_allowance_invalid", "This offline allowance was issued for another station.");
  const [vehicle, driver, client] = await Promise.all([
    prisma.clientVehicle.findFirst({ where: { id: p.veh, clientId: p.c }, select: { id: true, plateNumber: true, isActive: true, tankCapacity: true } }),
    prisma.clientDriver.findFirst({ where: { id: input.driverId, clientId: p.c }, select: { id: true, fullName: true, isActive: true } }),
    prisma.client.findFirst({ where: { id: p.c }, select: { id: true, companyName: true, email: true, billingModel: true, offlineAllowance: true, status: true } }),
  ]);
  if (!vehicle || !client) throw new DomainError(422, "offline_allowance_invalid", "The vehicle or client on this allowance no longer exists.");
  if (!driver) throw new DomainError(422, "offline_allowance_invalid", "That driver isn't on this client's account.");

  const at = opts.capturedAt;
  const issues: { severity: "MEDIUM" | "HIGH"; text: string }[] = [];
  if (at.getTime() > p.exp) issues.push({ severity: "HIGH", text: `The allowance had expired (${new Date(p.exp).toISOString()}) when the fill was captured.` });
  if (at.getTime() < p.iat - ISSUE_SKEW_MS) issues.push({ severity: "MEDIUM", text: "The fill was captured before the allowance was issued: check the device clock." });
  if (!driver.isActive) issues.push({ severity: "MEDIUM", text: `Driver ${driver.fullName} was switched off on the account.` });
  if (!vehicle.isActive) issues.push({ severity: "MEDIUM", text: `Vehicle ${vehicle.plateNumber} was switched off on the account.` });
  if (client.status !== "ACTIVE") issues.push({ severity: "HIGH", text: "The client account is suspended." });
  if (!client.offlineAllowance) issues.push({ severity: "MEDIUM", text: "Offline fuelling had been switched off for this client." });
  if (input.liters > Number(vehicle.tankCapacity) + 1e-9) issues.push({ severity: "HIGH", text: `${input.liters} L is more than the ${Number(vehicle.tankCapacity)} L tank.` });

  // The driver's proof is checked against the capture time (a code from then still verifies).
  let authMethod: AuthMethod = "NONE";
  try {
    authMethod = await verifyDriver(driver.id, { code: input.driverCode, pin: input.driverPin }, at);
  } catch (err) {
    issues.push({ severity: "HIGH", text: `Driver check failed: ${err instanceof Error ? err.message : "not verified"}` });
  }

  const totalAmount = Number((input.liters * p.pr).toFixed(2));
  const name = client.companyName || client.email;

  return prisma.$transaction(async (tx) => {
    // Lock the client row so two offline fills under one allowance are summed in order.
    await tx.client.updateMany({ where: { id: client.id }, data: { depositBalance: { increment: 0 } } });
    const prior = await tx.clientFuelOrder.aggregate({ where: { offlineAllowanceId: p.id, status: "DISPENSED" }, _sum: { liters: true } });
    const usedBefore = Number(prior._sum.liters ?? 0);
    if (usedBefore + input.liters > p.l + 1e-9) {
      issues.push({ severity: "HIGH", text: `Overdraw: ${floor2(usedBefore + input.liters - p.l)} L over the offline allowance of ${p.l} L (${usedBefore} L already used under it).` });
    }
    const order = await tx.clientFuelOrder.create({
      data: {
        tenantId: actor.tenantId,
        stationId: input.stationId,
        clientId: client.id,
        vehicleId: vehicle.id,
        driverId: driver.id,
        productType: p.p,
        liters: input.liters,
        pricePerLiter: p.pr,
        totalAmount,
        managerId: actor.userId,
        status: "DISPENSED",
        dispensedAt: at,
        authMethod,
        offlineAllowanceId: p.id,
        odometerReading: input.odometerReading ?? null,
        notes: input.notes ?? null,
      },
    });

    // Money moves even below zero: the fuel is already in the tank.
    const fresh = await tx.client.findUniqueOrThrow({ where: { id: client.id }, select: { depositBalance: true, outstandingDebt: true } });
    const description = `${input.liters}L ${p.p} @ ₦${p.pr}/L dispensed offline to ${vehicle.plateNumber}`;
    let balanceAfter: number;
    if (client.billingModel === "PREPAID") {
      const before = Number(fresh.depositBalance);
      balanceAfter = Number((before - totalAmount).toFixed(2));
      await tx.client.update({ where: { id: client.id }, data: { depositBalance: { decrement: totalAmount } } });
      await tx.clientWalletLedger.create({ data: { tenantId: actor.tenantId, clientId: client.id, type: "FUEL_DISPENSE", amount: totalAmount, balanceBefore: before, balanceAfter, reference: order.id, description } });
      if (balanceAfter < 0) issues.push({ severity: "HIGH", text: `The prepaid balance is now ₦${balanceAfter.toLocaleString("en-NG")} (below zero).` });
    } else {
      const before = Number(fresh.outstandingDebt);
      balanceAfter = Number((before + totalAmount).toFixed(2));
      await tx.client.update({ where: { id: client.id }, data: { outstandingDebt: { increment: totalAmount } } });
      await tx.clientWalletLedger.create({ data: { tenantId: actor.tenantId, clientId: client.id, type: "FUEL_DISPENSE", amount: totalAmount, balanceBefore: before, balanceAfter, reference: order.id, description: `${description} on credit` } });
      issues.push({ severity: "MEDIUM", text: "The account is no longer prepaid: the fill was added to its debt." });
    }
    await enqueue(tx, { type: FILL_DISPENSED_EVENT, tenantId: actor.tenantId, aggregateType: "ClientFuelOrder", aggregateId: order.id, payload: { orderId: order.id }, dedupeKey: `fill-receipt:${order.id}` });

    // 07 W5: overdraw (and every other breach) becomes one exception for a person.
    let exceptionId: string | null = null;
    if (issues.length) {
      const ticket = await tx.ticket.create({
        data: {
          tenantId: actor.tenantId,
          stationId: input.stationId,
          raisedById: actor.userId,
          // COM-005: its own category, so the inbox can sort and resolve offline fills apart from other station tickets.
          category: "OFFLINE_CLIENT_FILL",
          severity: issues.some((i) => i.severity === "HIGH") ? "HIGH" : "MEDIUM",
          origin: "MOBILE",
          status: "OPEN",
          title: `Offline client fill needs checking: ${name}, ${vehicle.plateNumber}`.slice(0, 200),
          description: `A station device recorded ${input.liters} L ${p.p} for ${name} (${vehicle.plateNumber}, driver ${driver.fullName}) at ${at.toISOString()} while offline (command ${opts.commandId}). It was recorded and charged at ₦${p.pr}/L.\n${issues.map((i) => `- ${i.text}`).join("\n")}\nCheck with the station and the client; void the fill or adjust the account if it shouldn't stand.`,
          sourceKey: `offline-fill:${order.id}`,
        },
        select: { id: true },
      });
      exceptionId = ticket.id;
    }
    const data = {
      order: { id: order.id, status: order.status, liters: input.liters, pricePerLiter: p.pr, totalAmount, dispensedAt: at.toISOString() },
      balanceAfter,
      issues: issues.map((i) => i.text),
      exceptionId,
    };
    await opts.inTx?.(tx, data);
    return data;
  });
}
