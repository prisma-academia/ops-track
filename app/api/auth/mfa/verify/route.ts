import { z } from "zod";
import { headers } from "next/headers";
import { prisma } from "@/lib/db/client";
import { getSession, readSessionToken, revokeSession } from "@/lib/auth/session";
import { checkMfa } from "@/lib/auth/mfa";
import { audit, requestMeta } from "@/lib/auth/audit";
import { resolveHost } from "@/lib/auth/context";
import { enterContext } from "@/lib/db/tenant-context";
import { enforceRateLimit, RATE_PRESETS } from "@/lib/auth/rate-limit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";

export const dynamic = "force-dynamic";

const Body = z
  .object({ code: z.string().max(20).optional(), recoveryCode: z.string().max(40).optional() })
  .refine((b) => !!b.code || !!b.recoveryCode, "Enter a code.");
const MAX_FAILS = 5;

/**
 * ID-005: finish sign-in (MFA_PENDING → FULL) or step up an existing session.
 * Five wrong codes end a pending sign-in.
 */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    if (resolveHost((await headers()).get("host")).mode !== "platform") throw new DomainError(404, "not_found", "Not found.");
    const body = Body.parse(await request.json());
    const meta = requestMeta(request);
    const token = await readSessionToken("PLATFORM");
    const session = await getSession(token);
    if (!session || session.userType !== "PLATFORM") throw new DomainError(401, "unauthenticated", "Sign in again.");
    await enforceRateLimit(RATE_PRESETS.LOGIN, [meta.ip, session.userId]);
    enterContext({ mode: "platform", tenantId: null });

    const user = await prisma.platformUser.findUnique({ where: { id: session.userId }, select: { status: true, mustChangePassword: true } });
    if (!user || user.status !== "ACTIVE") throw new DomainError(401, "unauthenticated", "Sign in again.");

    const now = new Date();
    const method = await checkMfa(session.userId, body, now);
    if (!method) {
      const fails = await prisma.platformUser.update({
        where: { id: session.userId },
        data: { failedLoginAttempts: { increment: 1 } },
        select: { failedLoginAttempts: true },
      });
      if (session.scope === "MFA_PENDING" && fails.failedLoginAttempts >= MAX_FAILS && token) {
        await revokeSession(token);
        throw new DomainError(401, "mfa_locked", "Too many wrong codes. Sign in again.");
      }
      throw new DomainError(401, "mfa_invalid", "That code did not match.");
    }

    const pending = session.scope === "MFA_PENDING";
    const scope = pending ? (user.mustChangePassword ? "MUST_CHANGE_PASSWORD" : "FULL") : session.scope;
    await prisma.session.updateMany({ where: { id: session.id, revokedAt: null }, data: { scope, mfaAt: now } });
    await prisma.platformUser.update({ where: { id: session.userId }, data: { failedLoginAttempts: 0 } });
    await audit({
      actorType: "PLATFORM_USER",
      actorId: session.userId,
      action: pending ? "auth.mfa_sign_in" : "auth.mfa_step_up",
      tenantId: null,
      targetType: "PlatformUser",
      targetId: session.userId,
      after: { method },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ verified: true, method, redirect: scope === "MUST_CHANGE_PASSWORD" ? "/auth/change-password" : "/dashboard" });
  } catch (e) {
    return handleError(e);
  }
}
