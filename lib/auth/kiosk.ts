import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hashPassword, verifyPassword, burnPasswordCheck } from "@/lib/auth/password";
import { hashSessionToken } from "@/lib/auth/session-token";
import { insertSession } from "@/lib/auth/session";
import { revokeDevice, type DeviceInfo } from "@/lib/auth/devices";
import { registerPushToken, unregisterPushToken } from "@/lib/notifications/push-tokens";

/**
 * ID-004 (US-2.3): station kiosk mode.
 *
 *   manager enrols the phone ──► kiosk key (shown once, kept by the app)
 *   manager sets a PIN per staff member on that kiosk
 *   staff picks their name + PIN ──► previous user's session ends, a short one starts
 *   lock (or idle in the app) ──► nobody signed in
 *   no request for KIOSK_IDLE_MS ──► the server ends the session too
 *
 * The kiosk's push token follows whoever is signed in on it (US-2.3): it is
 * moved to that person on a switch and taken away again on lock or retire.
 *
 * A PIN only means something together with the kiosk key: it is checked per
 * device, five wrong tries lock that person out on that kiosk for 15 minutes,
 * and only staff of the kiosk's station (or the owner) can have one.
 */
export const KIOSK_SESSION_MS = 2 * 3600_000;
/** Server-side idle limit for a kiosk session (the app also locks itself sooner). */
export const KIOSK_IDLE_MS = 15 * 60_000;
export const PIN_MAX_FAILURES = 5;
export const PIN_LOCK_MS = 15 * 60_000;
const PIN = /^\d{4,6}$/;
const WEAK = new Set(["0000", "1111", "1234", "12345", "123456", "4321", "654321", "000000", "111111"]);

export function assertPinShape(pin: string) {
  if (!PIN.test(pin)) throw new DomainError(400, "validation_error", "A PIN is 4 to 6 digits.");
  if (WEAK.has(pin) || /^(\d)\1+$/.test(pin)) throw new DomainError(400, "validation_error", "Choose a PIN that isn't easy to guess.");
}

/** Enrol a shared phone for a station. Returns the kiosk key once; only its hash is kept. */
export async function enrolKiosk(input: { tenantId: string; stationId: string; managerId: string; device: DeviceInfo; ip?: string | null; organizationId?: string | null }) {
  const station = await prisma.station.findFirst({ where: { id: input.stationId, tenantId: input.tenantId, ...(input.organizationId ? { organizationId: input.organizationId } : {}) }, select: { id: true, name: true } });
  if (!station) throw new DomainError(404, "not_found", "Station not found.");
  const kioskKey = randomBytes(32).toString("base64url");
  const device = await prisma.device.upsert({
    where: { userType_userId_installId: { userType: "TENANT", userId: input.managerId, installId: input.device.installId } },
    update: { kioskStationId: station.id, kioskKeyHash: hashSessionToken(kioskKey), currentUserId: null, revokedAt: null, name: input.device.name ?? `${station.name} kiosk`, lastIp: input.ip ?? null, lastSeenAt: new Date(), ...(input.device.pushToken !== undefined ? { pushToken: input.device.pushToken } : {}), ...(input.device.platform ? { platform: input.device.platform } : {}) },
    create: { userType: "TENANT", userId: input.managerId, tenantId: input.tenantId, installId: input.device.installId, name: input.device.name ?? `${station.name} kiosk`, platform: input.device.platform, appVersion: input.device.appVersion ?? null, kioskStationId: station.id, kioskKeyHash: hashSessionToken(kioskKey), lastIp: input.ip ?? null, pushToken: input.device.pushToken ?? null },
  });
  // The manager who enrolled it is not "on" the kiosk: the phone's push token must not reach them.
  if (device.pushToken) await unregisterPushToken(input.managerId, device.pushToken).catch(() => undefined);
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

export async function setKioskPin(input: { tenantId: string; deviceId: string; userId: string; pin: string; setById: string; organizationId?: string | null }) {
  assertPinShape(input.pin);
  const device = await prisma.device.findFirst({ where: { id: input.deviceId, tenantId: input.tenantId, kioskStationId: { not: null }, revokedAt: null, ...(await kioskOrgFilter(input.tenantId, input.organizationId)) } });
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
  let device = await kioskByKey(key);
  // Whoever was on it timed out on the server: nobody is on the kiosk any more.
  if (device.currentUserId && !(await liveKioskSession(device.id))) {
    await lockKiosk(device.id);
    device = { ...device, currentUserId: null };
  }
  const pins = await prisma.kioskPin.findMany({ where: { deviceId: device.id }, select: { userId: true, lockedUntil: true } });
  const users = await prisma.tenantUser.findMany({ where: { id: { in: pins.map((p) => p.userId) }, tenantId: device.tenantId, status: "ACTIVE" }, select: { id: true, firstName: true, lastName: true }, orderBy: { firstName: "asc" } });
  const locked = new Map(pins.map((p) => [p.userId, p.lockedUntil && p.lockedUntil > new Date() ? p.lockedUntil : null]));
  return { stationId: device.kioskStationId, currentUserId: device.currentUserId, people: users.map((u) => ({ id: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(" ") || "Staff", lockedUntil: locked.get(u.id) ?? null })) };
}

async function liveKioskSession(deviceId: string) {
  return prisma.session.findFirst({ where: { deviceId, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true, lastSeenAt: true, issuedAt: true, idleLimitSec: true } }).then((s) => {
    if (!s) return null;
    const idle = (s.idleLimitSec ?? KIOSK_IDLE_MS / 1000) * 1000;
    return Date.now() - (s.lastSeenAt ?? s.issuedAt).getTime() > idle ? null : s;
  });
}

/** End whoever is signed in on the kiosk, and take the kiosk's push token away from them. */
export async function lockKiosk(deviceId: string) {
  const now = new Date();
  const [device] = await prisma.$transaction([
    prisma.device.findUnique({ where: { id: deviceId }, select: { currentUserId: true, pushToken: true } }),
    prisma.session.updateMany({ where: { deviceId, revokedAt: null }, data: { revokedAt: now } }),
    prisma.device.update({ where: { id: deviceId }, data: { currentUserId: null } }),
  ]);
  if (device?.currentUserId && device.pushToken) await unregisterPushToken(device.currentUserId, device.pushToken).catch(() => undefined);
}

/**
 * Kiosks whose person went idle on the server (or whose session ran out) but
 * still show them as signed in: unbind them, so pushes stop going to someone
 * who has walked away. Run from the retention cron.
 */
export async function sweepIdleKiosks(): Promise<number> {
  const busy = await prisma.device.findMany({ where: { kioskStationId: { not: null }, currentUserId: { not: null }, revokedAt: null }, select: { id: true }, take: 500 });
  let swept = 0;
  for (const d of busy) {
    if (await liveKioskSession(d.id)) continue;
    await lockKiosk(d.id);
    swept++;
  }
  return swept;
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
  const session = await insertSession({ userId: user.id, userType: "TENANT", tenantId: device.tenantId, scope: "FULL", ip: input.ip, userAgent: input.userAgent, deviceId: device.id, ttlMs: KIOSK_SESSION_MS, idleLimitMs: KIOSK_IDLE_MS });
  await prisma.$transaction([
    prisma.kioskPin.update({ where: { id: row.id }, data: { failedAttempts: 0, lockedUntil: null, lastUsedAt: new Date() } }),
    prisma.device.update({ where: { id: device.id }, data: { currentUserId: user.id, lastSeenAt: new Date(), lastIp: input.ip ?? null } }),
  ]);
  // Push follows the person on the kiosk (and is taken from anyone else who had this token).
  if (device.pushToken) await registerPushToken(user.id, device.pushToken).catch(() => undefined);
  return { ...session, userId: user.id, tenantId: device.tenantId, stationId: device.kioskStationId };
}

/** Retire a kiosk: its key stops working and everyone on it is signed out. */
export async function retireKiosk(deviceId: string) {
  await lockKiosk(deviceId);
  await revokeDevice(deviceId);
  await prisma.device.update({ where: { id: deviceId }, data: { currentUserId: null, kioskKeyHash: null } });
}

/** The kiosk app reports its push token and version (key in `x-kiosk-key`). A new token is moved to whoever is on the kiosk. */
export async function updateKioskDevice(key: string, input: { pushToken?: string | null; appVersion?: string; platform?: DeviceInfo["platform"] }) {
  const device = await kioskByKey(key);
  const old = device.pushToken;
  await prisma.device.update({
    where: { id: device.id },
    data: { lastSeenAt: new Date(), ...(input.pushToken !== undefined ? { pushToken: input.pushToken } : {}), ...(input.appVersion !== undefined ? { appVersion: input.appVersion } : {}), ...(input.platform ? { platform: input.platform } : {}) },
  });
  if (input.pushToken !== undefined && input.pushToken !== old && device.currentUserId) {
    if (old) await unregisterPushToken(device.currentUserId, old).catch(() => undefined);
    if (input.pushToken) await registerPushToken(device.currentUserId, input.pushToken).catch(() => undefined);
  }
  return { updated: true };
}

const fullName = (u: { firstName: string | null; lastName: string | null }) => [u.firstName, u.lastName].filter(Boolean).join(" ") || "Staff";

/**
 * ID-004: an org-scoped manager only sees and manages the kiosks of their
 * organisation's stations. Returns a `kioskStationId` filter, or {} for
 * workspace-wide managers.
 */
export async function kioskOrgFilter(tenantId: string, organizationId: string | null | undefined) {
  if (!organizationId) return {};
  const stations = await prisma.station.findMany({ where: { tenantId, organizationId }, select: { id: true } });
  return { kioskStationId: { in: stations.map((s) => s.id) } };
}

/** Throws 404 unless the kiosk is in the workspace and, for an org-scoped manager, at one of their organisation's stations. */
export async function assertKioskInScope(tenantId: string, deviceId: string, organizationId: string | null | undefined) {
  const device = await prisma.device.findFirst({ where: { id: deviceId, tenantId, kioskStationId: { not: null }, ...(await kioskOrgFilter(tenantId, organizationId)) }, select: { id: true } });
  if (!device) throw new DomainError(404, "not_found", "Kiosk not found.");
  return device;
}

/** The business's kiosks for the management screen: station, who is on it now, how many PINs. */
export async function listKiosks(tenantId: string, organizationId?: string | null) {
  const kiosks = await prisma.device.findMany({
    where: { tenantId, kioskStationId: { not: null }, revokedAt: null, ...(await kioskOrgFilter(tenantId, organizationId)) },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, platform: true, appVersion: true, kioskStationId: true, currentUserId: true, lastSeenAt: true, createdAt: true, pushToken: true, _count: { select: { kioskPins: true } } },
  });
  const stationIds = [...new Set(kiosks.map((k) => k.kioskStationId!))];
  const userIds = [...new Set(kiosks.map((k) => k.currentUserId).filter((x): x is string => !!x))];
  const [stations, users] = await Promise.all([
    prisma.station.findMany({ where: { tenantId, id: { in: stationIds } }, select: { id: true, name: true } }),
    userIds.length ? prisma.tenantUser.findMany({ where: { tenantId, id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } }) : Promise.resolve([]),
  ]);
  const stationName = new Map(stations.map((s) => [s.id, s.name]));
  const userName = new Map(users.map((u) => [u.id, fullName(u)]));
  return kiosks.map(({ pushToken, ...k }) => ({
    ...k,
    stationName: stationName.get(k.kioskStationId!) ?? null,
    currentUserName: k.currentUserId ? (userName.get(k.currentUserId) ?? null) : null,
    hasPush: !!pushToken,
  }));
}

/** One kiosk: who has a PIN on it (and whether they are locked out), and who could be given one. */
export async function kioskDetail(tenantId: string, deviceId: string, organizationId?: string | null) {
  const device = await prisma.device.findFirst({ where: { id: deviceId, tenantId, kioskStationId: { not: null }, revokedAt: null, ...(await kioskOrgFilter(tenantId, organizationId)) }, select: { id: true, name: true, kioskStationId: true, currentUserId: true } });
  if (!device) throw new DomainError(404, "not_found", "Kiosk not found.");
  const [pins, staff] = await Promise.all([
    prisma.kioskPin.findMany({ where: { deviceId: device.id }, select: { userId: true, lockedUntil: true, lastUsedAt: true, updatedAt: true } }),
    prisma.tenantUser.findMany({ where: { tenantId, status: "ACTIVE", OR: [{ isOwner: true }, { stations: { some: { id: device.kioskStationId! } } }] }, select: { id: true, firstName: true, lastName: true, isOwner: true }, orderBy: { firstName: "asc" } }),
  ]);
  const pinOf = new Map(pins.map((p) => [p.userId, p]));
  const now = new Date();
  return {
    id: device.id,
    name: device.name,
    stationId: device.kioskStationId,
    currentUserId: device.currentUserId,
    people: staff.map((u) => {
      const p = pinOf.get(u.id);
      return { userId: u.id, name: fullName(u), isOwner: u.isOwner, hasPin: !!p, lockedUntil: p?.lockedUntil && p.lockedUntil > now ? p.lockedUntil : null, lastUsedAt: p?.lastUsedAt ?? null, pinSetAt: p?.updatedAt ?? null };
    }),
  };
}

/** Take someone's PIN off a kiosk (they left the station, or the PIN leaked). Signs them out of it if they are on it. */
export async function removeKioskPin(input: { tenantId: string; deviceId: string; userId: string; organizationId?: string | null }) {
  const device = await prisma.device.findFirst({ where: { id: input.deviceId, tenantId: input.tenantId, kioskStationId: { not: null }, ...(await kioskOrgFilter(input.tenantId, input.organizationId)) }, select: { id: true, currentUserId: true } });
  if (!device) throw new DomainError(404, "not_found", "Kiosk not found.");
  const removed = await prisma.kioskPin.deleteMany({ where: { deviceId: device.id, userId: input.userId } });
  if (device.currentUserId === input.userId) await lockKiosk(device.id);
  return { removed: removed.count > 0 };
}
