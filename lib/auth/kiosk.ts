import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hashPassword, verifyPassword, burnPasswordCheck } from "@/lib/auth/password";
import { hashSessionToken } from "@/lib/auth/session-token";
import { insertSession } from "@/lib/auth/session";
import { revokeDevice, type DeviceInfo } from "@/lib/auth/devices";

/**
 * ID-004 (US-2.3): station kiosk mode.
 *
 *   manager enrols the phone ──► kiosk key (shown once, kept by the app)
 *   manager sets a PIN per staff member on that kiosk
 *   staff picks their name + PIN ──► previous user's session ends, a short one starts
 *   lock (or idle in the app) ──► nobody signed in
 *
 * A PIN only means something together with the kiosk key: it is checked per
 * device, five wrong tries lock that person out on that kiosk for 15 minutes,
 * and only staff of the kiosk's station (or the owner) can have one.
 */
export const KIOSK_SESSION_MS = 2 * 3600_000;
export const PIN_MAX_FAILURES = 5;
export const PIN_LOCK_MS = 15 * 60_000;
const PIN = /^\d{4,6}$/;
const WEAK = new Set(["0000", "1111", "1234", "12345", "123456", "4321", "654321", "000000", "111111"]);

export function assertPinShape(pin: string) {
  if (!PIN.test(pin)) throw new DomainError(400, "validation_error", "A PIN is 4 to 6 digits.");
  if (WEAK.has(pin) || /^(\d)\1+$/.test(pin)) throw new DomainError(400, "validation_error", "Choose a PIN that isn't easy to guess.");
}

/** Enrol a shared phone for a station. Returns the kiosk key once; only its hash is kept. */
export async function enrolKiosk(input: { tenantId: string; stationId: string; managerId: string; device: DeviceInfo; ip?: string | null }) {
  const station = await prisma.station.findFirst({ where: { id: input.stationId, tenantId: input.tenantId }, select: { id: true, name: true } });
  if (!station) throw new DomainError(404, "not_found", "Station not found.");
  const kioskKey = randomBytes(32).toString("base64url");
  const device = await prisma.device.upsert({
    where: { userType_userId_installId: { userType: "TENANT", userId: input.managerId, installId: input.device.installId } },
    update: { kioskStationId: station.id, kioskKeyHash: hashSessionToken(kioskKey), currentUserId: null, revokedAt: null, name: input.device.name ?? `${station.name} kiosk`, lastIp: input.ip ?? null, lastSeenAt: new Date() },
    create: { userType: "TENANT", userId: input.managerId, tenantId: input.tenantId, installId: input.device.installId, name: input.device.name ?? `${station.name} kiosk`, platform: input.device.platform, appVersion: input.device.appVersion ?? null, kioskStationId: station.id, kioskKeyHash: hashSessionToken(kioskKey), lastIp: input.ip ?? null },
  });
  return { device, kioskKey };
}

/** The kiosk a key belongs to; refused once revoked. */
export async function kioskByKey(key: string) {
  const device = key ? await prisma.device.findUnique({ where: { kioskKeyHash: hashSessionToken(key) } }) : null;
  if (!device || device.revokedAt || !device.kioskStationId || !device.tenantId) throw new DomainError(401, "invalid_kiosk", "This device is no longer a kiosk. Ask a manager to enrol it again.");
  return device as typeof device & { kioskStationId: string; tenantId: string };
}

/** Staff who may use this kiosk: assigned to its station, or the owner. */
async function assertStationStaff(tenantId: string, stationId: string, userId: string) {
  const u = await prisma.tenantUser.findFirst({ where: { id: userId, tenantId, status: "ACTIVE", OR: [{ isOwner: true }, { stations: { some: { id: stationId } } }] }, select: { id: true } });
  if (!u) throw new DomainError(404, "not_found", "This person doesn't work at this station.");
}

export async function setKioskPin(input: { tenantId: string; deviceId: string; userId: string; pin: string; setById: string }) {
  assertPinShape(input.pin);
  const device = await prisma.device.findFirst({ where: { id: input.deviceId, tenantId: input.tenantId, kioskStationId: { not: null }, revokedAt: null } });
  if (!device) throw new DomainError(404, "not_found", "Kiosk not found.");
  await assertStationStaff(input.tenantId, device.kioskStationId!, input.userId);
  const pinHash = await hashPassword(input.pin);
  await prisma.kioskPin.upsert({
    where: { deviceId_userId: { deviceId: device.id, userId: input.userId } },
    update: { pinHash, failedAttempts: 0, lockedUntil: null, createdById: input.setById },
    create: { deviceId: device.id, userId: input.userId, pinHash, createdById: input.setById },
  });
}

/** Names for the kiosk's "who are you?" picker: people with a PIN on it. */
export async function kioskRoster(key: string) {
  const device = await kioskByKey(key);
  const pins = await prisma.kioskPin.findMany({ where: { deviceId: device.id }, select: { userId: true, lockedUntil: true } });
  const users = await prisma.tenantUser.findMany({ where: { id: { in: pins.map((p) => p.userId) }, tenantId: device.tenantId, status: "ACTIVE" }, select: { id: true, firstName: true, lastName: true }, orderBy: { firstName: "asc" } });
  const locked = new Map(pins.map((p) => [p.userId, p.lockedUntil && p.lockedUntil > new Date() ? p.lockedUntil : null]));
  return { stationId: device.kioskStationId, currentUserId: device.currentUserId, people: users.map((u) => ({ id: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(" ") || "Staff", lockedUntil: locked.get(u.id) ?? null })) };
}

/** End whoever is signed in on the kiosk. */
export async function lockKiosk(deviceId: string) {
  const now = new Date();
  await prisma.$transaction([
    prisma.session.updateMany({ where: { deviceId, revokedAt: null }, data: { revokedAt: now } }),
    prisma.device.update({ where: { id: deviceId }, data: { currentUserId: null } }),
  ]);
}

/** Switch the kiosk to a staff member by PIN. The previous user's session always ends first. */
export async function switchKioskUser(input: { key: string; userId: string; pin: string; ip?: string | null; userAgent?: string | null }) {
  const device = await kioskByKey(input.key);
  const row = await prisma.kioskPin.findUnique({ where: { deviceId_userId: { deviceId: device.id, userId: input.userId } } });
  if (!row) {
    await burnPasswordCheck(input.pin); // same timing as a wrong PIN
    throw new DomainError(401, "invalid_pin", "Wrong PIN.");
  }
  if (row.lockedUntil && row.lockedUntil > new Date()) throw new DomainError(429, "kiosk_pin_locked", "Too many wrong PINs. Try again later or ask a manager.");
  const good = await verifyPassword(row.pinHash, input.pin);
  if (!good) {
    const failures = row.failedAttempts + 1;
    const lock = failures >= PIN_MAX_FAILURES;
    await prisma.kioskPin.update({ where: { id: row.id }, data: { failedAttempts: lock ? 0 : failures, lockedUntil: lock ? new Date(Date.now() + PIN_LOCK_MS) : row.lockedUntil } });
    throw new DomainError(lock ? 429 : 401, lock ? "kiosk_pin_locked" : "invalid_pin", lock ? "Too many wrong PINs. Try again later or ask a manager." : "Wrong PIN.");
  }
  const user = await prisma.tenantUser.findFirst({ where: { id: input.userId, tenantId: device.tenantId, status: "ACTIVE" }, select: { id: true, mustChangePassword: true } });
  if (!user) throw new DomainError(401, "invalid_pin", "Wrong PIN.");
  await lockKiosk(device.id);
  const session = await insertSession({ userId: user.id, userType: "TENANT", tenantId: device.tenantId, scope: "FULL", ip: input.ip, userAgent: input.userAgent, deviceId: device.id, ttlMs: KIOSK_SESSION_MS });
  await prisma.$transaction([
    prisma.kioskPin.update({ where: { id: row.id }, data: { failedAttempts: 0, lockedUntil: null, lastUsedAt: new Date() } }),
    prisma.device.update({ where: { id: device.id }, data: { currentUserId: user.id, lastSeenAt: new Date(), lastIp: input.ip ?? null } }),
  ]);
  return { ...session, userId: user.id, tenantId: device.tenantId, stationId: device.kioskStationId };
}

/** Retire a kiosk: its key stops working and everyone on it is signed out. */
export async function retireKiosk(deviceId: string) {
  await revokeDevice(deviceId);
  await prisma.device.update({ where: { id: deviceId }, data: { currentUserId: null, kioskKeyHash: null } });
}
