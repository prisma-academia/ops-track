import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { matchTotp, newTotpSecret, hotp, base32Decode, stepAt, STEP_SECONDS } from "@/lib/auth/totp";
import { open, seal } from "@/lib/crypto/secret-box";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { businessDateOf, businessDayWindow } from "@/lib/shared/time";

/**
 * COM-002 (W5, US-11.2/11.3): who may fuel, how much today, and whether the
 * client admin must approve first. Worker-safe (no next/*).
 */
export const PIN_MAX_FAILURES = 5;
export const PIN_LOCK_MINUTES = 15;
/**
 * Fills that count against today's limits: dispensed, or approved / waiting
 * for approval and still inside the approval window. An expired request no
 * longer holds the litres (it can't be pumped), so it doesn't block the
 * vehicle for the rest of the day. Voided and cancelled fills never count.
 */
export const APPROVAL_TTL_MINUTES = 60;
export function countedFills(now: Date) {
  const cutoff = new Date(now.getTime() - APPROVAL_TTL_MINUTES * 60_000);
  return [
    { status: "DISPENSED" as const },
    { status: "PENDING_APPROVAL" as const, createdAt: { gt: cutoff } },
    { status: "APPROVED" as const, decidedAt: { gt: cutoff } },
  ];
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

// ---- Driver credentials -------------------------------------------------

export async function setDriverPin(driverId: string, pin: string) {
  // 4–5 digits, so a PIN is never mistaken for the 6-digit rotating code.
  if (!/^\d{4,5}$/.test(pin)) throw new DomainError(400, "validation_error", "The PIN must be 4 or 5 digits.");
  if (/^(\d)\1+$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin)) {
    throw new DomainError(400, "validation_error", "Pick a PIN that isn't a run or a repeated digit.");
  }
  await prisma.clientDriver.update({ where: { id: driverId }, data: { pinCodeHash: await hashPassword(pin), pinFailures: 0, pinLockedUntil: null } });
}

/** The driver's current rotating code (shown as a QR on the client's phone). Creates the seed on first use. */
export async function currentDriverCode(driverId: string, now = new Date()) {
  const d = await prisma.clientDriver.findUniqueOrThrow({ where: { id: driverId }, select: { authSecretEnc: true } });
  let secret = d.authSecretEnc ? open(d.authSecretEnc) : null;
  if (!secret) {
    secret = newTotpSecret();
    await prisma.clientDriver.update({ where: { id: driverId }, data: { authSecretEnc: seal(secret), lastCodeStep: null } });
  }
  const step = stepAt(now);
  const secondsLeft = STEP_SECONDS - (Math.floor(now.getTime() / 1000) % STEP_SECONDS);
  return { code: hotp(base32Decode(secret), step), secondsLeft };
}

export type DriverProof = { pin?: string | null; code?: string | null };
export type AuthMethod = "PIN" | "CODE" | "NONE";

/**
 * Checks the driver at the pump. A driver with a PIN or a code set up must
 * give one; five wrong PINs lock the driver for 15 minutes. A code works once.
 */
export async function verifyDriver(driverId: string, proof: DriverProof, now = new Date()): Promise<AuthMethod> {
  const d = await prisma.clientDriver.findUniqueOrThrow({
    where: { id: driverId },
    select: { pinCodeHash: true, authSecretEnc: true, lastCodeStep: true, pinFailures: true, pinLockedUntil: true },
  });
  const code = proof.code?.replace(/\s/g, "");
  if (code) {
    if (!d.authSecretEnc) throw new DomainError(403, "driver_auth_failed", "This driver has no code set up. Use the PIN.");
    const step = matchTotp(open(d.authSecretEnc), code, now, d.lastCodeStep);
    if (step === null) throw new DomainError(403, "driver_auth_failed", "The driver's code is wrong or has expired. Ask them to show the current one.");
    // Claim the step so the same code can't be used twice.
    const claimed = await prisma.clientDriver.updateMany({ where: { id: driverId, OR: [{ lastCodeStep: null }, { lastCodeStep: { lt: step } }] }, data: { lastCodeStep: step } });
    if (!claimed.count) throw new DomainError(403, "driver_auth_failed", "That code was already used. Ask for the next one.");
    return "CODE";
  }
  if (proof.pin) {
    if (!d.pinCodeHash) throw new DomainError(403, "driver_auth_failed", "This driver has no PIN set up.");
    if (d.pinLockedUntil && d.pinLockedUntil > now) throw new DomainError(429, "driver_locked", "Too many wrong PINs. Try again in a few minutes or use the driver's code.");
    if (!(await verifyPassword(d.pinCodeHash, proof.pin))) {
      const failures = d.pinFailures + 1;
      await prisma.clientDriver.update({
        where: { id: driverId },
        data: failures >= PIN_MAX_FAILURES ? { pinFailures: 0, pinLockedUntil: new Date(now.getTime() + PIN_LOCK_MINUTES * 60_000) } : { pinFailures: failures },
      });
      throw new DomainError(403, "driver_auth_failed", "Wrong PIN.");
    }
    if (d.pinFailures) await prisma.clientDriver.update({ where: { id: driverId }, data: { pinFailures: 0, pinLockedUntil: null } });
    return "PIN";
  }
  if (d.pinCodeHash || d.authSecretEnc) throw new DomainError(403, "driver_auth_required", "This driver must give their PIN or show their code.");
  return "NONE";
}

// ---- Limits & approval --------------------------------------------------

export async function tenantTimeZone(tenantId: string) {
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settingsJson: true } });
  return parseTenantSettings(t?.settingsJson).timezone;
}

export async function litresToday(db: Tx | typeof prisma, input: { tenantId: string; clientId: string; vehicleId: string; timeZone: string; now: Date; excludeOrderId?: string }) {
  const { start, end } = businessDayWindow(businessDateOf(input.now, input.timeZone), input.timeZone);
  const base = { tenantId: input.tenantId, OR: countedFills(input.now), createdAt: { gte: start, lt: end }, ...(input.excludeOrderId ? { id: { not: input.excludeOrderId } } : {}) };
  const [vehicle, client] = await Promise.all([
    db.clientFuelOrder.aggregate({ where: { ...base, vehicleId: input.vehicleId }, _sum: { liters: true } }),
    db.clientFuelOrder.aggregate({ where: { ...base, clientId: input.clientId }, _sum: { liters: true } }),
  ]);
  return { vehicle: Number(vehicle._sum.liters ?? 0), client: Number(client._sum.liters ?? 0) };
}

export type Limits = { vehicleDaily: number | null; clientDaily: number | null };
export function remaining(limits: Limits, used: { vehicle: number; client: number }) {
  return {
    vehicle: limits.vehicleDaily === null ? null : Math.max(0, limits.vehicleDaily - used.vehicle),
    client: limits.clientDaily === null ? null : Math.max(0, limits.clientDaily - used.client),
  };
}

export function assertWithinLimits(liters: number, limits: Limits, used: { vehicle: number; client: number }) {
  const left = remaining(limits, used);
  if (left.vehicle !== null && liters > left.vehicle + 1e-9) {
    throw new DomainError(400, "daily_limit_exceeded", `This vehicle can take ${left.vehicle} L more today (daily limit ${limits.vehicleDaily} L).`);
  }
  if (left.client !== null && liters > left.client + 1e-9) {
    throw new DomainError(400, "daily_limit_exceeded", `This client can take ${left.client} L more today across all vehicles (daily limit ${limits.clientDaily} L).`);
  }
}

export function needsClientApproval(rule: "MANAGER_ONLY" | "CLIENT_ADMIN_ALWAYS" | "OVER_THRESHOLD_ONLY", liters: number, threshold: number | null) {
  if (rule === "CLIENT_ADMIN_ALWAYS") return true;
  if (rule === "OVER_THRESHOLD_ONLY") return threshold !== null && liters > threshold;
  return false;
}

// ---- Settlement ---------------------------------------------------------

/**
 * Moves the money for a fill inside the caller's transaction: locks the
 * client row, re-checks the prepaid balance or credit line on fresh numbers,
 * then debits the wallet or adds to the debt and writes the wallet ledger.
 */
export async function settleFill(tx: Tx, input: { tenantId: string; clientId: string; billingModel: "PREPAID" | "POSTPAID"; orderId: string; totalAmount: number; description: string }) {
  await tx.client.updateMany({ where: { id: input.clientId, tenantId: input.tenantId }, data: { depositBalance: { increment: 0 } } });
  const fresh = await tx.client.findUnique({ where: { id: input.clientId }, select: { depositBalance: true, outstandingDebt: true, creditLimit: true } });
  if (!fresh) throw new DomainError(404, "not_found", "Client not found.");
  const depositNow = Number(fresh.depositBalance);
  const debtNow = Number(fresh.outstandingDebt);
  if (input.billingModel === "PREPAID") {
    if (depositNow + 0.005 < input.totalAmount) {
      throw new DomainError(402, "insufficient_deposit", `Insufficient prepaid balance. Available: ₦${depositNow.toLocaleString()}, Required: ₦${input.totalAmount.toLocaleString()}.`);
    }
    const balanceAfter = Number((depositNow - input.totalAmount).toFixed(2));
    await tx.client.update({ where: { id: input.clientId }, data: { depositBalance: { decrement: input.totalAmount } } });
    await tx.clientWalletLedger.create({ data: { tenantId: input.tenantId, clientId: input.clientId, type: "FUEL_DISPENSE", amount: input.totalAmount, balanceBefore: depositNow, balanceAfter, reference: input.orderId, description: input.description } });
    return balanceAfter;
  }
  if (debtNow + input.totalAmount > Number(fresh.creditLimit) + 0.005) {
    throw new DomainError(402, "credit_limit_exceeded", `Credit limit exceeded. Available credit: ₦${(Number(fresh.creditLimit) - debtNow).toLocaleString()}, Order amount: ₦${input.totalAmount.toLocaleString()}.`);
  }
  const balanceAfter = Number((debtNow + input.totalAmount).toFixed(2));
  await tx.client.update({ where: { id: input.clientId }, data: { outstandingDebt: { increment: input.totalAmount } } });
  await tx.clientWalletLedger.create({ data: { tenantId: input.tenantId, clientId: input.clientId, type: "FUEL_DISPENSE", amount: input.totalAmount, balanceBefore: debtNow, balanceAfter, reference: input.orderId, description: input.description } });
  return balanceAfter;
}
