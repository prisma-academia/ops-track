import { z } from "zod";
import { prisma } from "@/lib/db/client";
import {
  hashPassword,
  verifyPassword,
  validatePolicy,
  assertNotReused,
  recordPassword,
} from "@/lib/auth/password";
import {
  createSession,
  getSession,
  readSessionToken,
  revokeAllSessionsForUser,
} from "@/lib/auth/session";
import { audit, requestMeta } from "@/lib/auth/audit";
import { enforceRateLimit, RATE_PRESETS } from "@/lib/auth/rate-limit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { enterContext } from "@/lib/db/tenant-context";
import { clientProfileIncomplete } from "@/lib/auth/client-profile";
import { TENANT_HOME } from "@/lib/workspace/routes";

const Body = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(1),
});

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const { currentPassword, newPassword } = Body.parse(await request.json());
    const meta = requestMeta(request);

    const platformToken = await readSessionToken("PLATFORM");
    const tenantToken = await readSessionToken("TENANT");
    const clientToken = await readSessionToken("CLIENT");
    const session =
      (await getSession(platformToken)) ??
      (await getSession(tenantToken)) ??
      (await getSession(clientToken));
    if (!session) throw new DomainError(401, "unauthorized", "Authentication required.");
    // ID-005: a password-only (MFA_PENDING) session must not mint a full one by changing the password.
    if (session.scope === "MFA_PENDING") throw new DomainError(401, "unauthorized", "Enter the code from your authenticator app first.");

    await enforceRateLimit(RATE_PRESETS.CHANGE_PASSWORD, [meta.ip, session.userId]);

    enterContext({
      mode:
        session.userType === "PLATFORM"
          ? "platform"
          : session.userType === "TENANT"
            ? "tenant-admin"
            : "tenant-client",
      tenantId: session.tenantId,
    });

    const policy = validatePolicy(newPassword);
    if (!policy.ok) throw new DomainError(400, "weak_password", policy.reason);

    if (session.userType === "PLATFORM") {
      const user = await prisma.platformUser.findUnique({ where: { id: session.userId }, omit: { passwordHash: false } });
      if (!user) throw new DomainError(401, "unauthorized", "User not found.");
      if (!(await verifyPassword(user.passwordHash, currentPassword))) {
        throw new DomainError(401, "invalid_credentials", "Current password incorrect.");
      }
      const reuse = await assertNotReused("PLATFORM", user.id, newPassword);
      if (!reuse.ok) throw new DomainError(400, "password_reused", "Cannot reuse a recent password.");

      const newHash = await hashPassword(newPassword);
      await prisma.platformUser.update({
        where: { id: user.id },
        data: { passwordHash: newHash, mustChangePassword: false },
      });
      await recordPassword("PLATFORM", user.id, newHash);
      await revokeAllSessionsForUser("PLATFORM", user.id);
      const { token } = await createSession({
        userId: user.id,
        userType: "PLATFORM",
        tenantId: null,
        scope: "FULL",
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      await audit({
        actorType: "PLATFORM_USER",
        actorId: user.id,
        action: "auth.change_password",
        tenantId: null,
        targetType: "PlatformUser",
        targetId: user.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      return ok({ redirect: "/dashboard", token });
    }

    if (session.userType === "TENANT") {
      const user = await prisma.tenantUser.findUnique({ where: { id: session.userId }, omit: { passwordHash: false } });
      if (!user) throw new DomainError(401, "unauthorized", "User not found.");
      if (!(await verifyPassword(user.passwordHash, currentPassword))) {
        throw new DomainError(401, "invalid_credentials", "Current password incorrect.");
      }
      const reuse = await assertNotReused("TENANT", user.id, newPassword);
      if (!reuse.ok) throw new DomainError(400, "password_reused", "Cannot reuse a recent password.");

      const newHash = await hashPassword(newPassword);
      await prisma.tenantUser.update({
        where: { id: user.id },
        data: { passwordHash: newHash, mustChangePassword: false },
      });
      await recordPassword("TENANT", user.id, newHash);
      await revokeAllSessionsForUser("TENANT", user.id);
      const { token } = await createSession({
        userId: user.id,
        userType: "TENANT",
        tenantId: user.tenantId,
        scope: "FULL",
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      await audit({
        actorType: "TENANT_USER",
        actorId: user.id,
        action: "auth.change_password",
        tenantId: user.tenantId,
        targetType: "TenantUser",
        targetId: user.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      const tenant = await prisma.tenant.findUnique({
        where: { id: user.tenantId },
        select: { activeModules: true },
      });
      const modules = user.activeModules.filter((m) => tenant?.activeModules.includes(m));
      // UX-004: land on the role home ("Today") whichever modules the person has.
      const redirect = modules.includes("FLEET") || modules.includes("STATION") ? TENANT_HOME : "/admin/auth/login?error=no_access";
      return ok({ redirect, token });
    }

    // COM-003: a client team member changes their own password.
    const member = session.userType === "CLIENT" ? await prisma.clientMember.findUnique({ where: { id: session.userId }, omit: { passwordHash: false } }) : null;
    if (member) {
      if (!member.passwordHash || member.status !== "ACTIVE") throw new DomainError(401, "unauthorized", "User not found.");
      if (!(await verifyPassword(member.passwordHash, currentPassword))) {
        throw new DomainError(401, "invalid_credentials", "Current password incorrect.");
      }
      const reuse = await assertNotReused("CLIENT", member.id, newPassword);
      if (!reuse.ok) throw new DomainError(400, "password_reused", "Cannot reuse a recent password.");
      const newHash = await hashPassword(newPassword);
      await prisma.clientMember.update({ where: { id: member.id }, data: { passwordHash: newHash } });
      await recordPassword("CLIENT", member.id, newHash);
      await revokeAllSessionsForUser("CLIENT", member.id);
      const { token } = await createSession({ userId: member.id, userType: "CLIENT", tenantId: member.tenantId, scope: "FULL", ip: meta.ip, userAgent: meta.userAgent });
      await audit({ actorType: "CLIENT", actorId: member.id, action: "auth.change_password", tenantId: member.tenantId, targetType: "ClientMember", targetId: member.id, ip: meta.ip, userAgent: meta.userAgent });
      return ok({ redirect: "/dashboard", token });
    }

    if (session.userType === "CLIENT") {
      const user = await prisma.client.findUnique({ where: { id: session.userId }, omit: { passwordHash: false } });
      if (!user || !user.passwordHash) throw new DomainError(401, "unauthorized", "User not found.");
      if (!(await verifyPassword(user.passwordHash, currentPassword))) {
        throw new DomainError(401, "invalid_credentials", "Current password incorrect.");
      }
      const reuse = await assertNotReused("CLIENT", user.id, newPassword);
      if (!reuse.ok) throw new DomainError(400, "password_reused", "Cannot reuse a recent password.");

      const newHash = await hashPassword(newPassword);
      await prisma.client.update({
        where: { id: user.id },
        data: { passwordHash: newHash, mustChangePassword: false },
      });
      await recordPassword("CLIENT", user.id, newHash);
      await revokeAllSessionsForUser("CLIENT", user.id);
      const { token } = await createSession({
        userId: user.id,
        userType: "CLIENT",
        tenantId: user.tenantId,
        scope: "FULL",
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      await audit({
        actorType: "CLIENT",
        actorId: user.id,
        action: "auth.change_password",
        tenantId: user.tenantId,
        targetType: "Client",
        targetId: user.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      const profileIncomplete = clientProfileIncomplete(user.profileJson);
      return ok({ redirect: profileIncomplete ? "/profile" : "/dashboard", token });
    }

    throw new DomainError(400, "not_supported", "Unsupported session type.");
  } catch (e) {
    return handleError(e, request);
  }
}
