import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hashSessionToken } from "@/lib/auth/session-token";
import type { SessionUserType } from "@/lib/generated/prisma/enums";
import { unregisterPushToken } from "@/lib/notifications/push-tokens";

/**
 * ID-003: devices and rotating refresh tokens for the mobile apps.
 *
 *   sign in ──► device enrolled ──► session (access, 12 h) + refresh token (30 d)
 *   refresh ──► old refresh token spent ──► new session + new refresh token
 *   a spent refresh token used again ──► the whole device is revoked
 *
 * A refresh token is single use. Presenting one twice means two parties hold
 * it (a stolen copy), so every session and token on that device ends and the
 * user signs in again. Only hashes are stored, as for sessions (SEC-012).
 */
export const REFRESH_TTL_MS = 30 * 24 * 3600_000;

export const DeviceInput = z.object({
  installId: z.string().trim().min(8).max(100),
  name: z.string().trim().max(100).optional(),
  platform: z.enum(["IOS", "ANDROID", "WEB", "OTHER"]).optional(),
  appVersion: z.string().trim().max(40).optional(),
  pushToken: z.string().trim().max(400).optional(),
});
export type DeviceInfo = z.infer<typeof DeviceInput>;

const newToken = () => randomBytes(32).toString("base64url");

/** Register (or re-register) the install a user just signed in on. Signing in with a password clears an earlier revocation. */
export async function enrolDevice(input: { userId: string; userType: SessionUserType; tenantId: string | null; device: DeviceInfo; ip?: string | null }) {
  const d = input.device;
  // Fields the app leaves out keep what was stored.
  const given = { ...(d.name !== undefined ? { name: d.name } : {}), ...(d.appVersion !== undefined ? { appVersion: d.appVersion } : {}), ...(d.pushToken !== undefined ? { pushToken: d.pushToken } : {}), ...(d.platform !== undefined ? { platform: d.platform } : {}) };
  const seen = { lastSeenAt: new Date(), lastIp: input.ip ?? null, tenantId: input.tenantId };
  return prisma.device.upsert({
    where: { userType_userId_installId: { userType: input.userType, userId: input.userId, installId: d.installId } },
    update: { ...given, ...seen, revokedAt: null },
    create: { ...given, ...seen, userId: input.userId, userType: input.userType, installId: d.installId },
  });
}

export async function issueRefreshToken(deviceId: string): Promise<{ refreshToken: string; refreshExpiresAt: Date }> {
  const refreshToken = newToken();
  const refreshExpiresAt = new Date(Date.now() + REFRESH_TTL_MS);
  await prisma.refreshToken.create({ data: { id: hashSessionToken(refreshToken), deviceId, expiresAt: refreshExpiresAt } });
  return { refreshToken, refreshExpiresAt };
}

/**
 * End a device: its sessions and refresh tokens stop working at once, and its
 * push token is dropped (`10` §2.1), so a lost phone stops receiving
 * notifications too.
 */
export async function revokeDevice(deviceId: string) {
  const now = new Date();
  const [device] = await prisma.$transaction([
    prisma.device.findUnique({ where: { id: deviceId }, select: { userType: true, userId: true, currentUserId: true, pushToken: true } }),
    prisma.device.update({ where: { id: deviceId }, data: { revokedAt: now, pushToken: null } }),
    prisma.session.updateMany({ where: { deviceId, revokedAt: null }, data: { revokedAt: now } }),
    prisma.refreshToken.updateMany({ where: { deviceId, revokedAt: null }, data: { revokedAt: now } }),
  ]);
  if (device?.pushToken && device.userType === "TENANT") {
    for (const userId of new Set([device.userId, device.currentUserId].filter((x): x is string => !!x))) {
      // Best effort: the staff list is tenant-scoped and a background caller may have no tenant bound.
      await unregisterPushToken(userId, device.pushToken).catch(() => undefined);
    }
  }
}

/** Is the account behind a device still allowed in? Same rule as the guards: status ACTIVE (and, for staff, the same tenant). */
async function accountActive(d: { userId: string; userType: SessionUserType; tenantId: string | null }) {
  if (d.userType === "PLATFORM") return (await prisma.platformUser.findUnique({ where: { id: d.userId }, select: { status: true } }))?.status === "ACTIVE";
  if (d.userType === "TENANT") {
    const u = await prisma.tenantUser.findUnique({ where: { id: d.userId }, select: { status: true, tenantId: true } });
    return u?.status === "ACTIVE" && u.tenantId === d.tenantId;
  }
  const c = await prisma.client.findUnique({ where: { id: d.userId }, select: { status: true, tenantId: true } });
  return c?.status === "ACTIVE" && c.tenantId === d.tenantId;
}

/**
 * Spend a refresh token. Returns the device to mint a new session for; the
 * caller issues the session and the next refresh token.
 */
export async function spendRefreshToken(token: string) {
  const row = await prisma.refreshToken.findUnique({ where: { id: hashSessionToken(token) }, include: { device: true } });
  if (!row) throw new DomainError(401, "invalid_refresh", "Sign in again.");
  if (row.usedAt) {
    // Reuse: someone else has a copy. End everything on the device.
    await revokeDevice(row.deviceId);
    throw new DomainError(401, "refresh_reused", "This sign-in was used somewhere else, so the device was signed out. Sign in again.");
  }
  if (row.revokedAt || row.device.revokedAt || row.expiresAt <= new Date()) throw new DomainError(401, "invalid_refresh", "Sign in again.");
  // Claim it atomically, so two refreshes racing with the same token can't both win.
  const claimed = await prisma.refreshToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (claimed.count !== 1) {
    await revokeDevice(row.deviceId);
    throw new DomainError(401, "refresh_reused", "This sign-in was used somewhere else, so the device was signed out. Sign in again.");
  }
  if (!(await accountActive(row.device))) {
    await revokeDevice(row.deviceId);
    throw new DomainError(401, "invalid_refresh", "This account can't sign in. Contact your administrator.");
  }
  return row.device;
}

/** The devices a user is signed in on, newest activity first. */
export async function listDevices(userType: SessionUserType, userId: string) {
  return prisma.device.findMany({
    where: { userType, userId, revokedAt: null },
    orderBy: { lastSeenAt: "desc" },
    select: { id: true, name: true, platform: true, appVersion: true, lastSeenAt: true, lastIp: true, createdAt: true, _count: { select: { sessions: { where: { revokedAt: null, expiresAt: { gt: new Date() } } } } } },
  });
}
