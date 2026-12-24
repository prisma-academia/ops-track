import { z } from "zod";
import { headers } from "next/headers";
import { prisma } from "@/lib/db/client";
import { createSession } from "@/lib/auth/session";
import { redeemHandoff } from "@/lib/auth/handoff";
import { audit, requestMeta } from "@/lib/auth/audit";
import { resolveHost } from "@/lib/auth/context";
import { enterContext } from "@/lib/db/tenant-context";
import { enforceRateLimit, isLocked, RATE_PRESETS } from "@/lib/auth/rate-limit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { TENANT_HOME } from "@/lib/workspace/routes";
import { supportSessionForHandoff } from "@/lib/auth/impersonation-session";

export const dynamic = "force-dynamic";

const Body = z.object({ code: z.string().min(1).max(100) });

/**
 * DOM-005 / SS-003: exchange a hand-off code for a session on this tenant
 * host. Only served on a tenant host (the session cookie is host-only).
 */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const { code } = Body.parse(await request.json());
    const meta = requestMeta(request);
    await enforceRateLimit(RATE_PRESETS.LOGIN, [meta.ip]);

    const host = resolveHost((await headers()).get("host"));
    if (host.mode !== "tenant") throw new DomainError(404, "not_found", "Not found.");
    const tenant = await prisma.tenant.findUnique({ where: { slug: host.slug } });
    if (!tenant || tenant.status !== "ACTIVE") throw new DomainError(403, "tenant_blocked", "This workspace is not active.");
    enterContext({ mode: "tenant-admin", tenantId: tenant.id });

    const result = await redeemHandoff(prisma, code, { tenantId: tenant.id, userAgent: meta.userAgent });
    if (!result.ok) {
      throw new DomainError(
        401,
        "handoff_invalid",
        result.reason === "other_browser"
          ? "This sign-in link belongs to another browser. Sign in with your password."
          : "This sign-in link has expired or was already used. Sign in with your password.",
      );
    }
    if (result.userType !== "TENANT") throw new DomainError(401, "handoff_invalid", "Sign in with your password.");

    const user = await prisma.tenantUser.findUnique({ where: { id: result.userId } });
    if (!user || user.tenantId !== tenant.id || user.status !== "ACTIVE" || isLocked(user.lockedUntil)) {
      throw new DomainError(401, "handoff_invalid", "Sign in with your password.");
    }

    // ID-008: a support ("view as") hand-off: the session ends with its log, is never a
    // sign-in of the user (no lastLoginAt, no password step) and is audited as the staff member.
    if (result.impersonationId) {
      const support = await supportSessionForHandoff(result.impersonationId, tenant.id, user.id);
      if (!support || support.ttlMs < 1000) throw new DomainError(401, "handoff_invalid", "This support session has ended. Start a new one from the console.");
      await createSession({ userId: user.id, userType: "TENANT", tenantId: tenant.id, scope: "FULL", ip: meta.ip, userAgent: meta.userAgent, ttlMs: support.ttlMs, impersonation: { id: support.id, readOnly: support.readOnly } });
      await audit({
        actorType: "PLATFORM_USER",
        actorId: support.platformUserId,
        action: "impersonation.sign_in",
        tenantId: tenant.id,
        targetType: "TenantUser",
        targetId: user.id,
        after: { impersonationId: support.id, readOnly: support.readOnly, impersonating: user.id },
        impersonationId: support.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      return ok({ redirect: TENANT_HOME });
    }

    await prisma.tenantUser.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const scope = user.mustChangePassword ? "MUST_CHANGE_PASSWORD" : "FULL";
    await createSession({ userId: user.id, userType: "TENANT", tenantId: tenant.id, scope, ip: meta.ip, userAgent: meta.userAgent });
    await audit({
      actorType: "TENANT_USER",
      actorId: user.id,
      action: "auth.handoff",
      tenantId: tenant.id,
      targetType: "TenantUser",
      targetId: user.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    const modules = user.activeModules.filter((m) => tenant.activeModules.includes(m));
    // UX-004: land on the role home ("Today") whichever modules the person has.
    const home = modules.includes("FLEET") || modules.includes("STATION") ? TENANT_HOME : "/admin";
    return ok({ redirect: user.mustChangePassword ? "/admin/auth/change-password" : home });
  } catch (e) {
    return handleError(e, request);
  }
}
