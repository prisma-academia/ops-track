import { cookies, headers } from "next/headers";
import { randomBytes } from "node:crypto";
import {
  ABSOLUTE_TTL_MS,
  findUsableSession,
  hashSessionToken,
  isLegacyTokenShape,
  sessionCookieName,
  sessionCookieNames,
} from "@/lib/auth/session-token";
import { prisma } from "@/lib/db/client";
import { enterRequestId } from "@/lib/api/request-id";
import { env, isProd } from "@/lib/env";
import type { SessionUserType, SessionScope } from "@/lib/generated/prisma/enums";

function cookieNameFor(userType: SessionUserType): string {
  return sessionCookieName(userType);
}

function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export type CreateSessionInput = {
  userId: string;
  userType: SessionUserType;
  tenantId: string | null;
  scope: SessionScope;
  ip?: string | null;
  userAgent?: string | null;
  /** ID-003: the enrolled device (mobile sign-in and refresh). */
  deviceId?: string | null;
  /** ID-004: a shorter life than the default (kiosk sessions). */
  ttlMs?: number;
  /** ID-004: end the session after this long without a request (kiosk sessions). */
  idleLimitMs?: number;
  /** ID-008: a support "view as" session opened from this ImpersonationLog row. */
  impersonation?: { id: string; readOnly: boolean } | null;
};

/** Store a new session and return its token, without setting a cookie (mobile refresh). */
export async function insertSession(input: CreateSessionInput): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken();
  const ttl = Math.min(input.ttlMs ?? Infinity, ABSOLUTE_TTL_MS[input.userType]);
  const expiresAt = new Date(Date.now() + ttl);
  await prisma.session.create({
    data: {
      id: hashSessionToken(token), // SEC-012: only the hash is stored
      lastSeenAt: new Date(),
      userId: input.userId,
      userType: input.userType,
      tenantId: input.tenantId,
      scope: input.scope,
      expiresAt,
      ip: input.ip ?? null,
      userAgent: input.userAgent ?? null,
      deviceId: input.deviceId ?? null,
      idleLimitSec: input.idleLimitMs ? Math.max(60, Math.round(input.idleLimitMs / 1000)) : null,
      impersonationId: input.impersonation?.id ?? null,
      impersonationReadOnly: input.impersonation ? input.impersonation.readOnly : null,
    },
  });
  return { token, expiresAt };
}

export async function createSession(input: CreateSessionInput): Promise<{ token: string; expiresAt: Date }> {
  const { token, expiresAt } = await insertSession(input);
  const jar = await cookies();
  // Drop a cookie left under an older name so only the new one is sent.
  for (const name of sessionCookieNames(input.userType)) {
    if (name !== cookieNameFor(input.userType) && jar.get(name)) jar.delete(name);
  }
  jar.set(cookieNameFor(input.userType), token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    expires: expiresAt,
    domain: cookieDomain(input.userType),
  });
  return { token, expiresAt };
}

function cookieDomain(userType: SessionUserType): string | undefined {
  if (!isProd) return undefined;
  // DOM-004 / SEC-011: every session cookie is host-only. The platform cookie
  // used to be Domain=<apex>, which sent platform sessions to every tenant
  // subdomain. The console now lives on its own host (admin.<apex>).
  void userType;
  return undefined;
}

function bearerFromAuthorization(value: string | null): string | null {
  if (!value?.startsWith("Bearer ")) return null;
  const token = value.slice("Bearer ".length).trim();
  return token || null;
}

export async function readSessionToken(userType: SessionUserType): Promise<string | null> {
  const jar = await cookies();
  let cookieToken: string | null = null;
  for (const name of sessionCookieNames(userType)) {
    cookieToken = jar.get(name)?.value ?? null;
    if (cookieToken) break;
  }

  const h = await headers();
  // ARCH-002: so error bodies of handlers that don't pass the request id still carry it.
  enterRequestId(h.get("x-request-id"));
  const bearer = bearerFromAuthorization(h.get("authorization"));

  // Mobile stores the session id and sends it as Bearer. Prefer it over cookies so a
  // stale Set-Cookie from a previous login cannot shadow the token the app persists.
  if (h.get("x-mobile-app") === "1" && bearer) return bearer;

  return cookieToken ?? bearer ?? null;
}

export type LoadedSession = {
  id: string;
  userId: string;
  userType: SessionUserType;
  tenantId: string | null;
  scope: SessionScope;
  expiresAt: Date;
  /** ID-005: last authenticator check on this session. */
  mfaAt: Date | null;
  /** ID-008: set on an OpsTrack support ("view as") session. */
  impersonationId: string | null;
  /** ID-003: the enrolled app install this session belongs to (null for browsers). */
  deviceId: string | null;
  /** ID-004: set on kiosk sessions. */
  idleLimitSec: number | null;
};

export async function getSession(token: string | null | undefined): Promise<LoadedSession | null> {
  // SEC-012: hashed lookup, pre-hash upgrade, expiry, revocation, idle limit.
  const s = await findUsableSession<NonNullable<Awaited<ReturnType<typeof prisma.session.findUnique>>>>(prisma, token);
  if (!s) return null;
  return {
    id: s.id,
    userId: s.userId,
    userType: s.userType,
    tenantId: s.tenantId,
    scope: s.scope,
    expiresAt: s.expiresAt,
    mfaAt: s.mfaAt ?? null,
    impersonationId: s.impersonationId ?? null,
    deviceId: s.deviceId ?? null,
    idleLimitSec: s.idleLimitSec ?? null,
  };
}

export async function revokeSession(token: string): Promise<void> {
  const ids = [hashSessionToken(token), ...(isLegacyTokenShape(token) ? [token] : [])];
  await prisma.session.updateMany({
    where: { id: { in: ids }, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllSessionsForUser(
  userType: SessionUserType,
  userId: string
): Promise<void> {
  await prisma.session.updateMany({
    where: { userType, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/**
 * Revoke all tenant + client sessions for a tenant. Called when a tenant is
 * suspended/archived so live sessions stop working immediately (PRD §13).
 * `Session` is a global model, safe under the Prisma scope guard.
 */
export async function revokeAllSessionsForTenant(tenantId: string): Promise<void> {
  await prisma.session.updateMany({
    where: {
      tenantId,
      userType: { in: ["TENANT", "CLIENT", "TRANSPORTER"] },
      revokedAt: null,
    },
    data: { revokedAt: new Date() },
  });
}

export async function clearSessionCookie(userType: SessionUserType): Promise<void> {
  const jar = await cookies();
  for (const name of sessionCookieNames(userType)) {
    jar.set(name, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: isProd,
      path: "/",
      expires: new Date(0),
      domain: cookieDomain(userType),
    });
    jar.delete(name);
  }
}

export { env };
