import { z } from "zod";
import { headers } from "next/headers";
import { prisma } from "@/lib/db/client";
import { records } from "@/lib/db/repositories/records";
import { getSession, readSessionToken, revokeSession } from "@/lib/auth/session";
import { checkMfa, type MfaSubject } from "@/lib/auth/mfa";
import { issueRefreshToken } from "@/lib/auth/devices";
import { audit, requestMeta } from "@/lib/auth/audit";
import { resolveTenantFromHeaders } from "@/lib/auth/context";
import { enterContext } from "@/lib/db/tenant-context";
import { enforceRateLimit, RATE_PRESETS } from "@/lib/auth/rate-limit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { TENANT_HOME } from "@/lib/workspace/routes";

export const dynamic = "force-dynamic";

const Body = z
  .object({ code: z.string().max(20).optional(), recoveryCode: z.string().max(40).optional() })
  .refine((b) => !!b.code || !!b.recoveryCode, "Enter a code.");
const MAX_FAILS = 5;

/**
 * ID-005: finish sign-in (MFA_PENDING → FULL) or step up an existing session.
 * Console staff on the console host; workspace staff on a workspace host.
 * Five wrong codes end a pending sign-in. A workspace sign-in from the app
 * (session tied to a device) gets its refresh token here, once the code is in.
 */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const h = await headers();
    // Mobile clients name their workspace with x-tenant-slug on the api. host, as for sign-in.
    const host = resolveTenantFromHeaders(h.get("host"), h.get("x-tenant-slug"));
    if (host.mode !== "platform" && host.mode !== "tenant") throw new DomainError(404, "not_found", "Not found.");
    const tenantHost = host.mode === "tenant";
    const userType = tenantHost ? ("TENANT" as const) : ("PLATFORM" as const);
    const body = Body.parse(await request.json());
    const meta = requestMeta(request);
    const token = await readSessionToken(userType);
    const session = await getSession(token);
    if (!session || session.userType !== userType || (tenantHost && !session.tenantId)) throw new DomainError(401, "unauthenticated", "Sign in again.");
    await enforceRateLimit(RATE_PRESETS.LOGIN, [meta.ip, session.userId]);
    if (host.mode === "tenant") {
      // The session must belong to the workspace this host (or x-tenant-slug) names.
      const tenant = await prisma.tenant.findUnique({ where: { slug: host.slug }, select: { id: true } });
      if (!tenant || tenant.id !== session.tenantId) throw new DomainError(401, "unauthenticated", "Sign in again.");
    }
    if (tenantHost) enterContext({ mode: "tenant-admin", tenantId: session.tenantId });
    else enterContext({ mode: "platform", tenantId: null });

    const user = tenantHost
      ? await records.tenantUser(session.userId, { status: true, mustChangePassword: true, tenantId: true })
      : await prisma.platformUser.findUnique({ where: { id: session.userId }, select: { status: true, mustChangePassword: true } });
    if (!user || user.status !== "ACTIVE" || (tenantHost && "tenantId" in user && user.tenantId !== session.tenantId)) throw new DomainError(401, "unauthenticated", "Sign in again.");

    const who: MfaSubject = { type: userType, id: session.userId };
    const now = new Date();
    const method = await checkMfa(who, body, now);
    if (!method) {
      const fails = tenantHost
        ? await prisma.tenantUser.update({ where: { id: session.userId }, data: { failedLoginAttempts: { increment: 1 } }, select: { failedLoginAttempts: true } })
        : await prisma.platformUser.update({ where: { id: session.userId }, data: { failedLoginAttempts: { increment: 1 } }, select: { failedLoginAttempts: true } });
      if (session.scope === "MFA_PENDING" && fails.failedLoginAttempts >= MAX_FAILS && token) {
        await revokeSession(token);
        throw new DomainError(401, "mfa_locked", "Too many wrong codes. Sign in again.");
      }
      throw new DomainError(401, "mfa_invalid", "That code did not match.");
    }

    const pending = session.scope === "MFA_PENDING";
    const scope = pending ? (user.mustChangePassword ? "MUST_CHANGE_PASSWORD" : "FULL") : session.scope;
    await prisma.session.updateMany({ where: { id: session.id, revokedAt: null }, data: { scope, mfaAt: now } });
    if (tenantHost) await prisma.tenantUser.update({ where: { id: session.userId }, data: { failedLoginAttempts: 0 } });
    else await prisma.platformUser.update({ where: { id: session.userId }, data: { failedLoginAttempts: 0 } });

    // ID-003 + ID-005: an app sign-in waits for its refresh token until the code is entered.
    let refresh = {};
    if (tenantHost && pending) {
      const row = await prisma.session.findUnique({ where: { id: session.id }, select: { deviceId: true } });
      if (row?.deviceId) refresh = { deviceId: row.deviceId, ...(await issueRefreshToken(row.deviceId)) };
    }

    await audit({
      actorType: tenantHost ? "TENANT_USER" : "PLATFORM_USER",
      actorId: session.userId,
      action: pending ? "auth.mfa_sign_in" : "auth.mfa_step_up",
      tenantId: tenantHost ? session.tenantId : null,
      targetType: tenantHost ? "TenantUser" : "PlatformUser",
      targetId: session.userId,
      after: { method },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    const redirect = tenantHost
      ? scope === "MUST_CHANGE_PASSWORD" ? "/admin/auth/change-password" : TENANT_HOME
      : scope === "MUST_CHANGE_PASSWORD" ? "/auth/change-password" : "/dashboard";
    return ok({ verified: true, method, redirect, ...refresh });
  } catch (e) {
    return handleError(e, request);
  }
}
