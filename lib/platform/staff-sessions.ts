import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { PlatformActor } from "@/lib/auth/permissions";
import { getSession, readSessionToken } from "@/lib/auth/session";
import type { StaffSessionRow } from "./staff-sessions-shared";

export type { StaffSessionRow };

/**
 * CON-001 / todov1/22 §2.2 (Security & audit: staff sessions/devices): the
 * console sessions that are still live, and signing one out. Session ids are
 * token hashes and never leave the server; rows carry a short handle made
 * from them instead. Platform context.
 */

const handleOf = (sessionId: string) => createHash("sha256").update(`staff-session:${sessionId}`).digest("hex").slice(0, 24);

/** The public handle of a staff session (shared by the Settings and Security & audit screens). */
export const staffSessionHandle = handleOf;

export const RevokeStaffSessionInput = z.strictObject({
  handle: z.string().trim().regex(/^[a-f0-9]{24}$/, "Not a session handle."),
  /** Optional on Settings; the Security & audit screen always asks for one. Audited. */
  reason: z.string().trim().min(5, "Say why (at least 5 characters).").max(300).optional(),
});

/** The session id of the staff member making this request (cookie), if any. */
export async function currentPlatformSessionId(): Promise<string | null> {
  return (await getSession(await readSessionToken("PLATFORM")))?.id ?? null;
}

const live = (now: Date) => ({ userType: "PLATFORM" as const, revokedAt: null, expiresAt: { gt: now } });

export async function listStaffSessions(currentSessionId: string | null, now = new Date()): Promise<StaffSessionRow[]> {
  const rows = await prisma.session.findMany({
    where: live(now),
    orderBy: [{ lastSeenAt: { sort: "desc", nulls: "last" } }, { issuedAt: "desc" }],
    take: 200,
    select: { id: true, userId: true, issuedAt: true, lastSeenAt: true, expiresAt: true, mfaAt: true, ip: true, userAgent: true },
  });
  const ids = [...new Set(rows.map((r) => r.userId))];
  const staff = ids.length ? await prisma.platformUser.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, firstName: true, lastName: true, isSuperAdmin: true } }) : [];
  const who = new Map(staff.map((s) => [s.id, s]));
  return rows.map((r) => {
    const s = who.get(r.userId);
    return {
      handle: handleOf(r.id),
      userId: r.userId,
      name: s ? `${s.firstName ?? ""} ${s.lastName ?? ""}`.trim() || s.email : r.userId,
      email: s?.email ?? null,
      isOwner: !!s?.isSuperAdmin,
      issuedAt: r.issuedAt.toISOString(),
      lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
      expiresAt: r.expiresAt.toISOString(),
      twoStep: !!r.mfaAt,
      ip: r.ip,
      device: describeAgent(r.userAgent),
      current: currentSessionId === r.id,
    };
  });
}

/** Sign a staff session out. Only an owner can sign out an owner; your own session is signed out with Log out. */
export async function revokeStaffSession(actor: PlatformActor, handle: string, currentSessionId: string | null, now = new Date()) {
  const rows = await prisma.session.findMany({ where: live(now), select: { id: true, userId: true, ip: true } });
  const row = rows.find((r) => handleOf(r.id) === handle);
  if (!row) throw new DomainError(404, "not_found", "That session has already ended.");
  if (row.id === currentSessionId) throw new DomainError(409, "invalid_transition", "This is your current session. Use Log out instead.");
  const owner = await prisma.platformUser.findUnique({ where: { id: row.userId }, select: { isSuperAdmin: true } });
  if (owner?.isSuperAdmin && !actor.isSuperAdmin) throw new DomainError(403, "target_protected", "Only an owner can sign out an owner.");
  await prisma.session.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: now } });
  return { userId: row.userId, ip: row.ip };
}

/** A short "Browser on OS" label from the user agent (no fingerprinting, just for people). */
export function describeAgent(ua: string | null | undefined): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "unknown system";
  return `${browser} on ${os}`;
}
