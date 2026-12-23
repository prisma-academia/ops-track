import { createHash } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hashSessionToken } from "@/lib/auth/session-token";
import { revokeDevice } from "@/lib/auth/devices";
import type { SessionUserType } from "@/lib/generated/prisma/enums";

/**
 * ID-003 (US-2.8): "where am I signed in?" for the account settings screen.
 *
 * Lists the person's live sessions (browsers and app installs) with the
 * device, the last activity and a coarse network address, and lets them end
 * one or all the others. The stored session id is a hash of the token; the
 * screen gets a second hash of it, so nothing it holds can be replayed.
 */

/** Public handle for a session row: a hash of the stored (already hashed) id. */
export function sessionHandle(storedId: string): string {
  return createHash("sha256").update(`session-handle:${storedId}`).digest("base64url").slice(0, 22);
}

/** Coarse network address: the last part of an IPv4 address (or the tail of an IPv6 one) is hidden. */
export function coarseIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const v4 = ip.replace(/^::ffff:/, "");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) return v4.split(".").slice(0, 3).join(".") + ".x";
  if (ip.includes(":")) return ip.split(":").filter(Boolean).slice(0, 3).join(":") + "::/48";
  return null;
}

/** A short, readable label from a user agent ("Chrome on Windows"). No parsing library: the common families only. */
export function describeUserAgent(ua: string | null | undefined): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /okhttp|Expo|Dalvik|CFNetwork/i.test(ua) ? "Mobile app" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad|iOS/.test(ua) ? "iOS" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : null;
  return os ? `${browser} on ${os}` : browser;
}

export type SessionRow = {
  handle: string;
  current: boolean;
  label: string;
  kind: "browser" | "app" | "kiosk" | "support";
  deviceId: string | null;
  platform: string | null;
  appVersion: string | null;
  network: string | null;
  signedInAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
};

type Who = { userType: SessionUserType; userId: string; tenantId: string | null };

async function liveSessions(who: Who) {
  return prisma.session.findMany({
    where: { userType: who.userType, userId: who.userId, ...(who.tenantId ? { tenantId: who.tenantId } : {}), revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: [{ lastSeenAt: "desc" }, { issuedAt: "desc" }],
    take: 100,
    select: { id: true, issuedAt: true, lastSeenAt: true, expiresAt: true, ip: true, userAgent: true, impersonationId: true, impersonationReadOnly: true, device: { select: { id: true, name: true, platform: true, appVersion: true, kioskStationId: true, revokedAt: true } } },
  });
}

/** The person's live sessions, newest activity first; `currentToken` marks the one making the request. */
export async function listSessions(who: Who, currentToken: string | null): Promise<SessionRow[]> {
  const currentId = currentToken ? hashSessionToken(currentToken) : null;
  const rows = await liveSessions(who);
  return rows
    .filter((s) => !s.device?.revokedAt)
    .map((s) => ({
      handle: sessionHandle(s.id),
      current: s.id === currentId,
      // ID-008: a support ("view as") session opened by OpsTrack staff is labelled as such, so the person can see it and end it.
      label: s.impersonationId ? `OpsTrack support${s.impersonationReadOnly === false ? "" : " (view only)"}` : s.device?.name || describeUserAgent(s.userAgent),
      kind: s.impersonationId ? "support" : s.device?.kioskStationId ? "kiosk" : s.device ? "app" : "browser",
      deviceId: s.device?.id ?? null,
      platform: s.device?.platform ?? null,
      appVersion: s.device?.appVersion ?? null,
      network: coarseIp(s.ip),
      signedInAt: s.issuedAt,
      lastSeenAt: s.lastSeenAt ?? s.issuedAt,
      expiresAt: s.expiresAt,
    }));
}

/**
 * Sign one session out. A session on an app install ends the whole device
 * (its refresh token would otherwise mint a new one), except on a shared
 * kiosk, where only this person's session ends.
 */
export async function endSession(who: Who, handle: string): Promise<{ deviceRevoked: boolean }> {
  const rows = await liveSessions(who);
  const row = rows.find((s) => sessionHandle(s.id) === handle);
  if (!row) throw new DomainError(404, "not_found", "That sign-in has already ended.");
  if (row.device && !row.device.kioskStationId) {
    await revokeDevice(row.device.id);
    return { deviceRevoked: true };
  }
  await prisma.session.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
  return { deviceRevoked: false };
}

/**
 * "Sign out everywhere else": every other session ends, and every app install
 * of the person (other than the one making the request) is revoked, so no
 * refresh token can bring a session back.
 */
export async function endOtherSessions(who: Who, currentToken: string | null): Promise<{ sessions: number; devices: number }> {
  const currentId = currentToken ? hashSessionToken(currentToken) : null;
  const current = currentId ? await prisma.session.findUnique({ where: { id: currentId }, select: { deviceId: true } }) : null;
  const devices = await prisma.device.findMany({
    where: { userType: who.userType, userId: who.userId, revokedAt: null, kioskStationId: null, ...(current?.deviceId ? { id: { not: current.deviceId } } : {}) },
    select: { id: true },
  });
  for (const d of devices) await revokeDevice(d.id);
  const ended = await prisma.session.updateMany({
    where: { userType: who.userType, userId: who.userId, revokedAt: null, ...(currentId ? { id: { not: currentId } } : {}) },
    data: { revokedAt: new Date() },
  });
  return { sessions: ended.count, devices: devices.length };
}
